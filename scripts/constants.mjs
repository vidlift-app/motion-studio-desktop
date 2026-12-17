// Writes src/main/generated.ts from the studio's own release settings (../release.json) and runtime pins
// (../runtime/runtime.json), so the app ships the release key, the GitHub App id and the uv checksums it was built
// with, never reading them at run time. In the public installer repo those files are not there: the committed
// generated.ts is used as it is.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const out = path.join(here, "..", "src", "main", "generated.ts");
const releaseFile = path.join(here, "..", "..", "release.json");
const runtimeFile = path.join(here, "..", "..", "runtime", "runtime.json");
if (!fs.existsSync(releaseFile) || !fs.existsSync(runtimeFile)) {
  console.log("constants: studio/release.json is not here, keeping src/main/generated.ts");
  process.exit(0);
}
const rel = JSON.parse(fs.readFileSync(releaseFile, "utf8"));
const rt = JSON.parse(fs.readFileSync(runtimeFile, "utf8"));
const uv = {
  "win32-x64": rt.uv["win-x64"],
  "darwin-arm64": rt.uv["mac-arm64"],
  "darwin-x64": rt.uv["mac-x64"],
};
const lines = [
  "// Written by scripts/constants.mjs from studio/release.json and studio/runtime/runtime.json. Don't edit by hand.",
  "",
  `export const RELEASES_REPO = ${JSON.stringify(rel.repo)};`,
  `export const CATALOG = ${JSON.stringify((rel.repo_folder || "") + rel.catalog)};`,
  `export const RELEASE_PUBLIC_KEY = ${JSON.stringify(rel.public_key)};`,
  `export const GITHUB_CLIENT_ID = ${JSON.stringify(rel.github_app_client_id)};`,
  `export const LICENSE_SERVER_DEFAULT = ${JSON.stringify(rel.license_server)};`,
  `export const LICENSE_PUBLIC_KEY_DEFAULT = ${JSON.stringify(rel.license_public_key)};`,
  `export const COMMUNITY_URL = ${JSON.stringify(rel.community_url || "https://www.skool.com/yta-insiders")};`,
  `export const PYTHON = ${JSON.stringify(rt.python)};`,
  `export const UV_VERSION = ${JSON.stringify(rt.uv.version)};`,
  `export const UV_ASSETS: Record<string, { url: string; sha256: string }> = ${JSON.stringify(uv, null, 2)};`,
  "",
];
const text = lines.join("\n");
const before = fs.existsSync(out) ? fs.readFileSync(out, "utf8") : "";
if (before !== text) fs.writeFileSync(out, text);
console.log(`constants: src/main/generated.ts ${before === text ? "is current" : "written"}`);
