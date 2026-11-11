// Licence activation from the wizard: the member's VL- key and GitHub token go to the licence server (VidLift's, the
// same key for both apps; contract: vidlift docs/desktop/contracts.md section 2). The signed answer is kept as the
// studio keeps it (studio/license.py: user/license.json), so the studio carries on from there.

import { createHash, randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { verifyEd25519 } from "./catalog";
import { LICENSE_PUBLIC_KEY, LICENSE_SERVER, USER_AGENT } from "./constants";
import type { LicenseResult } from "../shared/types";

export interface Signed {
  key: string;
  license: string;
  signature: string;
}

export function machine(id: string, appVersion: string): Record<string, string> {
  const arch = os.arch() === "x64" ? "x64" : os.arch();
  return {
    id,
    name: os.hostname(),
    os: process.platform === "win32" ? "windows" : process.platform === "darwin" ? "mac" : "linux",
    arch,
    app: "motion-studio",
    app_version: appVersion,
  };
}

/** The licence's fields once its signature holds, else null. */
export function readSigned(s: Signed, publicKey = LICENSE_PUBLIC_KEY): Record<string, any> | null {
  if (!s.license || !s.signature || !verifyEd25519(Buffer.from(s.license, "utf-8"), s.signature, publicKey)) return null;
  try {
    const lic = JSON.parse(s.license);
    const want = lic.license_key_sha256;
    if (want && createHash("sha256").update(s.key, "utf-8").digest("hex") !== want) return null;
    return lic;
  } catch {
    return null;
  }
}

/** Ask the server. The signed answer comes back with the result, for the install to write. */
export async function activate(
  key: string,
  githubToken: string,
  machineId: string,
  appVersion: string,
): Promise<{ result: LicenseResult; signed: Signed | null }> {
  let r: Response;
  try {
    r = await fetch(`${LICENSE_SERVER}/api/license/activate`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "User-Agent": USER_AGENT },
      body: JSON.stringify({ key, github_token: githubToken, machine: machine(machineId, appVersion) }),
      signal: AbortSignal.timeout(30_000),
    });
  } catch {
    return {
      result: { ok: false, error: "unreachable", canContinue: true,
        message: "The licence server could not be reached. You can carry on; the studio checks the key again later." },
      signed: null,
    };
  }
  const body = (await r.json().catch(() => ({}))) as Record<string, any>;
  if (r.ok) {
    const signed = { key, license: String(body.license ?? ""), signature: String(body.signature ?? "") };
    const lic = readSigned(signed);
    if (!lic) {
      return { result: { ok: false, error: "bad_license", canContinue: true,
        message: "The licence server's answer could not be checked. You can carry on; the studio tries again later." }, signed: null };
    }
    return {
      result: { ok: true, status: lic.status === "ended" ? "ended" : "active", name: lic.member?.name, updatesUntil: lic.updates_until ?? null },
      signed,
    };
  }
  if (r.status >= 400 && r.status < 500) {
    return { result: { ok: false, error: String(body.error ?? `http_${r.status}`), canContinue: false,
      message: String(body.message ?? `The licence server refused the key (${r.status}).`) }, signed: null };
  }
  return { result: { ok: false, error: "unreachable", canContinue: true,
    message: `The licence server had a problem (${r.status}). You can carry on; the studio checks the key again later.` }, signed: null };
}

/** user/license.json as studio/license.py reads it, and user/machine-id. */
export async function writeLicense(userDir: string, key: string | null, signed: Signed | null): Promise<void> {
  await fs.mkdir(userDir, { recursive: true });
  if (!key) return;
  const now = new Date().toISOString().replace(/\.\d+Z$/, "Z");
  const body = signed ? { ...signed, checked_at: now, error: null } : { key };
  await fs.writeFile(path.join(userDir, "license.json"), JSON.stringify(body, null, 2));
}

export async function machineId(userDir: string): Promise<string> {
  const f = path.join(userDir, "machine-id");
  try {
    const got = (await fs.readFile(f, "utf-8")).trim();
    if (got) return got;
  } catch {
    /* a new one */
  }
  const id = randomUUID();
  await fs.mkdir(userDir, { recursive: true });
  await fs.writeFile(f, id);
  return id;
}
