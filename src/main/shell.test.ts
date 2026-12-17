// Unit tests for the parts of the shell that need no window: `npm run build:main && npm test`.
import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import { mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { parseLine, layout, bootCommand } from "./boot";
import { channelFor, forInstall, inviteId, latest, newer, verifyEd25519, sha256File, type Catalog } from "./catalog";
import { candidates } from "./claude";
import { normalizeKey } from "./key";
import { readSigned } from "./license";
import { defaultInstallDir } from "./state";

function keyPair() {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const raw = publicKey.export({ format: "jwk" }).x as string;
  return { pub: Buffer.from(raw, "base64url").toString("base64"), privateKey };
}

test("licence keys: dashes, case, spaces and a missing VL- are fine; 0/O/1/I are not", () => {
  assert.equal(normalizeKey("vl-abcd-efgh-jkmn-pqrs"), "VL-ABCD-EFGH-JKMN-PQRS");
  assert.equal(normalizeKey(" ABCD EFGH JKMN PQRS "), "VL-ABCD-EFGH-JKMN-PQRS");
  assert.equal(normalizeKey("VL-ABCD-EFGH-JKMN-PQR0"), null);
  assert.equal(normalizeKey("VL-ABCD-EFGH-JKMN"), null);
  assert.equal(normalizeKey(""), null);
});

test("the catalog's signature is checked over its exact bytes", () => {
  const { pub, privateKey } = keyPair();
  const data = Buffer.from('{"channels":{}}\n');
  const sig = sign(null, data, privateKey).toString("base64");
  assert.ok(verifyEd25519(data, sig, pub));
  assert.ok(!verifyEd25519(Buffer.from('{"channels":{} }\n'), sig, pub));
  assert.ok(!verifyEd25519(data, sig, keyPair().pub));
  assert.ok(!verifyEd25519(data, "not base64", pub));
});

test("Beta offers whichever of Beta and Stable is newer", () => {
  const e = (v: string) => ({ version: v, file: `${v}.zip`, asset: "x", sha256: "0" });
  const c: Catalog = { channels: { stable: { core: e("2026.11.12") }, beta: { core: e("2026.11.10") } } };
  assert.equal(latest(c, "stable")?.version, "2026.11.12");
  assert.equal(latest(c, "beta")?.version, "2026.11.12");
  c.channels.beta.core = e("2026.11.12.2");
  assert.equal(latest(c, "beta")?.version, "2026.11.12.2");
  assert.ok(newer("2026.11.12.2", "2026.11.12"));
  assert.ok(!newer("2026.11.9", "2026.11.12"));
  assert.equal(latest({ channels: {} }, "stable"), null);
});

test("A first install takes the Beta while Stable has nothing, and then follows Beta", () => {
  const e = (v: string) => ({ version: v, file: `${v}.zip`, asset: "x", sha256: "0" });
  const c: Catalog = { channels: { beta: { core: e("2026.11.11.1") } } };
  assert.deepEqual(forInstall(c, "stable"), { entry: e("2026.11.11.1"), channel: "beta" });
  c.channels.stable = { core: e("2026.11.10") };
  assert.deepEqual(forInstall(c, "stable"), { entry: e("2026.11.10"), channel: "stable" });
  assert.equal(forInstall({ channels: {} }, "beta"), null);
});

test("boot.py's progress lines", () => {
  assert.deepEqual(parseLine('@@ {"step": "node", "state": "start", "text": "Downloading Node.js"}'),
    { kind: "step", step: "node", state: "start", text: "Downloading Node.js", pct: null });
  assert.deepEqual(parseLine('@@ {"step": "packages", "state": "progress", "text": "3 of 9 MB", "pct": 33}'),
    { kind: "step", step: "packages", state: "progress", text: "3 of 9 MB", pct: 33 });
  assert.deepEqual(parseLine('@@ {"ready": true, "port": 18812}'), { kind: "ready", port: 18812 });
  assert.deepEqual(parseLine("  Motion Studio Pro X is running"), { kind: "text", text: "Motion Studio Pro X is running" });
  assert.deepEqual(parseLine("@@ {broken"), { kind: "text", text: "@@ {broken" });
  assert.equal(parseLine("   "), null);
});

test("boot.py runs on uv's own Python inside the install", () => {
  const l = layout(path.join("D:", "MSPX"), "win32");
  assert.equal(l.uv, path.join("D:", "MSPX", "runtime", "uv", "uv.exe"));
  const c = bootCommand(l, ["--setup-only"]);
  assert.equal(c.cmd, l.uv);
  assert.deepEqual(c.args.slice(0, 4), ["run", "--no-project", "--python", "3.12"]);
  assert.equal(c.env.UV_PYTHON_PREFERENCE, "only-managed");
  assert.equal(c.env.UV_PYTHON_INSTALL_DIR, path.join(l.runtime, "python"));
  assert.equal(layout("/x", "darwin").uv, path.join("/x", "runtime", "uv", "uv"));
});

test("Claude Code is looked for where its installers put it", () => {
  const win = candidates({ PATH: "" , APPDATA: "C:\\A", LOCALAPPDATA: "C:\\L" }, "C:\\Users\\m", "win32");
  assert.ok(win.includes(path.join("C:\\Users\\m", ".local", "bin", "claude.exe")));
  assert.ok(win.includes(path.join("C:\\A", "npm", "claude.cmd")));
  const mac = candidates({ PATH: "" }, "/Users/m", "darwin");
  assert.ok(mac.includes(path.join("/Users/m", ".local", "bin", "claude")));
  assert.ok(mac.includes("/opt/homebrew/bin/claude"));
});

test("the default install folder", () => {
  assert.equal(defaultInstallDir("win32", { LOCALAPPDATA: "C:\\L" }, "C:\\Users\\m"), path.join("C:\\L", "MotionStudioProX"));
  assert.equal(defaultInstallDir("darwin", {}, "/Users/m"), path.join("/Users/m", "Library", "Application Support", "MotionStudioProX"));
});

test("a licence is only read when its signature and key hold", () => {
  const { pub, privateKey } = keyPair();
  const key = "VL-ABCD-EFGH-JKMN-PQRS";
  const sha = require("node:crypto").createHash("sha256").update(key).digest("hex");
  const license = JSON.stringify({ status: "active", license_key_sha256: sha, member: { name: "Jane" } });
  const signature = sign(null, Buffer.from(license), privateKey).toString("base64");
  assert.equal(readSigned({ key, license, signature }, pub)?.member.name, "Jane");
  assert.equal(readSigned({ key: "VL-ABCD-EFGH-JKMN-PQRT", license, signature }, pub), null);
  assert.equal(readSigned({ key, license: license.replace("active", "ended"), signature }, pub), null);
});

test("a file's SHA-256", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "mspx-"));
  const f = path.join(dir, "a.txt");
  writeFileSync(f, "abc");
  assert.equal(await sha256File(f), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
});


test("Beta is by invitation: only an invited login installs and follows Beta", () => {
  const e = (version: string) => ({ version, file: `${version}.zip`, asset: "a", sha256: "x" });
  const betaOnly: Catalog = { channels: { beta: { core: e("2026.12.18") }, stable: {} }, beta_invites: [inviteId("Tester")] };
  assert.equal(inviteId("tester"), inviteId(" TESTER "));
  assert.equal(channelFor(betaOnly, "tester", "stable"), "beta");
  assert.equal(channelFor(betaOnly, "someone", "beta"), "stable");
  assert.deepEqual(forInstall(betaOnly, "stable", "tester"), { entry: e("2026.12.18"), channel: "beta" });
  assert.equal(forInstall(betaOnly, "beta", "someone"), null);  // not invited, nothing on Stable yet
  const both: Catalog = { ...betaOnly, channels: { beta: { core: e("2026.12.18") }, stable: { core: e("2026.12.10") } } };
  assert.deepEqual(forInstall(both, "beta", "someone"), { entry: e("2026.12.10"), channel: "stable" });
  // A catalog without the list (an older one) keeps the member's choice
  const old: Catalog = { channels: { beta: { core: e("2026.12.18") } } };
  assert.equal(channelFor(old, "someone", "beta"), "beta");
  assert.deepEqual(forInstall(old, "stable", "someone"), { entry: e("2026.12.18"), channel: "beta" });
});
