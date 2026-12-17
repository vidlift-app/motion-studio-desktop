// The signed release catalog and its downloads, read the way the studio's updater reads them (studio/updates.py):
// the catalog is refused unless the release key signed it, and the zip is refused unless its SHA-256 matches.

import { createHash, createPublicKey, verify as edVerify } from "node:crypto";
import { createWriteStream, promises as fs } from "node:fs";
import path from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { CATALOG, GITHUB_API, RELEASE_PUBLIC_KEY, RELEASES_REPO, TEST_RELEASES } from "./constants";
import { headers } from "./github";

export interface Entry {
  version: string;
  name?: string;
  file: string;
  asset: string;
  sha256: string;
  size?: number;
  [k: string]: unknown;
}

export interface Catalog {
  channels: Record<string, Record<string, Entry>>;
  [k: string]: unknown;
}

/** Ed25519 over the exact bytes; keys are raw 32 bytes, base64 (as release.py writes them). */
export function verifyEd25519(data: Buffer, signatureB64: string, publicKeyB64: string): boolean {
  try {
    const raw = Buffer.from(publicKeyB64, "base64");
    if (raw.length !== 32) return false;
    const key = createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: raw.toString("base64url") }, format: "jwk" });
    return edVerify(null, data, key, Buffer.from(signatureB64.trim(), "base64"));
  } catch {
    return false;
  }
}

export class NoAccess extends Error {}

function parse(data: Buffer, sig: string, publicKey: string): Catalog {
  if (!verifyEd25519(data, sig, publicKey)) throw new Error("The release list's signature does not match, so it was refused.");
  return JSON.parse(data.toString("utf-8")) as Catalog;
}

export async function fetchCatalog(token: string | null, publicKey = RELEASE_PUBLIC_KEY): Promise<Catalog> {
  if (TEST_RELEASES) {
    // A rehearsal folder keeps the plain names; CATALOG may carry the app's folder in the releases repo
    const name = path.basename(CATALOG);
    const data = await fs.readFile(path.join(TEST_RELEASES, name));
    const sig = await fs.readFile(path.join(TEST_RELEASES, `${name}.sig`), "utf-8");
    return parse(data, sig, publicKey);
  }
  const base = `${GITHUB_API}/repos/${RELEASES_REPO}/contents/`;
  const [body, sig] = await Promise.all([
    fetch(base + CATALOG, { headers: headers(token, "application/vnd.github.raw") }),
    fetch(base + CATALOG + ".sig", { headers: headers(token, "application/vnd.github.raw") }),
  ]);
  if ([401, 403, 404].includes(body.status)) {
    throw new NoAccess(
      "This GitHub account can't see the releases yet. Accept your VidLift GitHub invite in your email " +
        "(it comes from GitHub, sent by YTA Insiders), or sign in with the GitHub account you connected, then try again.",
    );
  }
  if (!body.ok || !sig.ok) throw new Error(`GitHub did not send the release list (${body.status}).`);
  return parse(Buffer.from(await body.arrayBuffer()), await sig.text(), publicKey);
}

export function vkey(version: string): number[] {
  return version.split(".").map((p) => Number.parseInt(p, 10) || 0);
}

export function newer(a: string, b: string): boolean {
  const x = vkey(a);
  const y = vkey(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] ?? 0) - (y[i] ?? 0);
    if (d !== 0) return d > 0;
  }
  return false;
}

/** The core a channel offers: Beta gets whichever of Beta's and Stable's is newer (updates.offer). */
export function latest(catalog: Catalog, channel: string): Entry | null {
  const stable = catalog.channels?.stable?.core ?? null;
  if (channel !== "beta") return stable;
  const beta = catalog.channels?.beta?.core ?? null;
  if (beta && (!stable || newer(beta.version, stable.version))) return beta;
  return stable;
}

/** How the catalog names an invited Beta tester: a hash of the GitHub login (studio/updates.py invite_id). */
export function inviteId(login: string): string {
  return createHash("sha256").update(`mspx-beta:${login.trim().toLowerCase()}`).digest("hex");
}

/** Beta is by invitation, as VidLift's (2026-12-17): with the signed `beta_invites` list, an invited login installs and
 *  follows Beta and every other Stable. A catalog without the list keeps the member's choice (older releases). */
export function channelFor(catalog: Catalog, login: string | null | undefined, chosen: string): "stable" | "beta" {
  const ids = catalog.beta_invites as string[] | undefined;
  if (!Array.isArray(ids)) return chosen === "beta" ? "beta" : "stable";
  return login && ids.includes(inviteId(login)) ? "beta" : "stable";
}

/** What a first install gets: the channel's core or, while Stable has nothing yet (the first Betas, for testers), the
 *  newest Beta, and that install then follows Beta. With the invite list, only an invited login gets a Beta. */
export function forInstall(catalog: Catalog, chosen: string, login?: string | null): { entry: Entry; channel: "stable" | "beta" } | null {
  const channel = channelFor(catalog, login, chosen);
  if (Array.isArray(catalog.beta_invites) && channel === "stable") {
    const stable = latest(catalog, "stable");
    return stable ? { entry: stable, channel: "stable" } : null;
  }
  const own = latest(catalog, channel);
  if (own) return { entry: own, channel: channel === "beta" ? "beta" : "stable" };
  const beta = latest(catalog, "beta");
  return beta ? { entry: beta, channel: "beta" } : null;
}

export async function sha256File(p: string): Promise<string> {
  const h = createHash("sha256");
  const f = await fs.open(p, "r");
  try {
    for await (const chunk of f.createReadStream()) h.update(chunk as Buffer);
  } finally {
    await f.close().catch(() => undefined);
  }
  return h.digest("hex");
}

/** A release asset through the API with the member's token (or a local test folder), checked against its SHA-256
 * before it is moved into place. A plain URL with no token is a public download (uv). */
export async function download(
  url: string,
  token: string | null,
  dest: string,
  sha256: string,
  progress?: (fraction: number) => void,
): Promise<string> {
  await fs.mkdir(path.dirname(dest), { recursive: true });
  if ((await fs.stat(dest).catch(() => null)) && (await sha256File(dest)) === sha256.toLowerCase()) return dest;
  const part = `${dest}.${process.pid}.part`;
  try {
    if (url.startsWith("local:")) {
      if (!TEST_RELEASES) throw new Error("This release is only in a test folder.");
      await fs.copyFile(path.join(TEST_RELEASES, url.slice("local:".length)), part);
    } else {
      const r = await fetch(url, { headers: headers(token, "application/octet-stream"), redirect: "follow" });
      if (!r.ok || !r.body) throw new Error(`The download stopped (${r.status}) for ${path.basename(dest)}.`);
      const total = Number(r.headers.get("content-length") || 0);
      let got = 0;
      let last = 0;
      const meter = new Transform({
        transform(chunk: Buffer, _enc, done) {
          got += chunk.length;
          if (progress && total && got - last > 1 << 20) {
            last = got;
            progress(got / total);
          }
          done(null, chunk);
        },
      });
      await pipeline(Readable.fromWeb(r.body as never), meter, createWriteStream(part));
    }
    if ((await sha256File(part)) !== sha256.toLowerCase()) throw new Error(`${path.basename(dest)} did not match its checksum, so it was discarded.`);
    await fs.rename(part, dest);
  } finally {
    await fs.rm(part, { force: true });
  }
  return dest;
}
