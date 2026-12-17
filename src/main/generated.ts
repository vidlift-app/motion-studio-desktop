// Written by scripts/constants.mjs from studio/release.json and studio/runtime/runtime.json. Don't edit by hand.

export const RELEASES_REPO = "vidlift-app/vidlift-releases";
export const CATALOG = "motion-studio/catalog.json";
export const RELEASE_PUBLIC_KEY = "C9QQjY0xL0o+PPWr6QPnI8AqiHNobLNDlmjVi/udh5M=";
export const GITHUB_CLIENT_ID = "Iv23liJQbS4wqBXJEMDe";
export const LICENSE_SERVER_DEFAULT = "https://license.vidlift.io";
export const LICENSE_PUBLIC_KEY_DEFAULT = "Nb9dA42PmGueE2tBbg7JT2jBunyuyoRh69ORMF3hKPM=";
export const COMMUNITY_URL = "https://www.skool.com/yta-insiders";
export const PYTHON = "3.12";
export const UV_VERSION = "0.12.19";
export const UV_ASSETS: Record<string, { url: string; sha256: string }> = {
  "win32-x64": {
    "url": "https://github.com/astral-sh/uv/releases/download/0.12.19/uv-x86_64-pc-windows-msvc.zip",
    "sha256": "6dbb02d79e419522f1c500f0adb1cddcff0cda7d59b0d66ea7f5e3b4a1b2f5f0"
  },
  "darwin-arm64": {
    "url": "https://github.com/astral-sh/uv/releases/download/0.12.19/uv-aarch64-apple-darwin.tar.gz",
    "sha256": "a9a8df1eedeb192f2e47e40e2faabfb387db4b850209118786d42f89dde3e0ba"
  },
  "darwin-x64": {
    "url": "https://github.com/astral-sh/uv/releases/download/0.12.19/uv-x86_64-apple-darwin.tar.gz",
    "sha256": "cb5fa57bafe68fc0fb94b17f06bee0b0b9a7feb94ccbd110445afa0696e39273"
  }
};
