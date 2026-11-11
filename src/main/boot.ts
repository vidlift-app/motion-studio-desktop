// studio/boot.py, the program every install runs on each start: how to run it, and how to read the lines it prints
// with --progress json (`@@ {"step": ..., "state": ..., "text": ..., "pct": ...}` and `@@ {"ready": true, "port": N}`).

import path from "node:path";
import { PYTHON } from "./constants";

export type BootLine =
  | { kind: "step"; step: string; state: string; text: string; pct: number | null }
  | { kind: "ready"; port: number }
  | { kind: "text"; text: string };

export function parseLine(line: string): BootLine | null {
  const s = line.trim();
  if (!s) return null;
  if (!s.startsWith("@@ ")) return { kind: "text", text: s };
  try {
    const j = JSON.parse(s.slice(3)) as Record<string, unknown>;
    if (j.ready) return { kind: "ready", port: Number(j.port) };
    return {
      kind: "step",
      step: String(j.step ?? ""),
      state: String(j.state ?? ""),
      text: String(j.text ?? ""),
      pct: typeof j.pct === "number" ? j.pct : null,
    };
  } catch {
    return { kind: "text", text: s };
  }
}

export interface Layout {
  install: string;
  runtime: string;
  state: string;
  user: string;
  uv: string;
  boot: string;
}

export function layout(install: string, platform = process.platform): Layout {
  const runtime = path.join(install, "runtime");
  return {
    install,
    runtime,
    state: path.join(install, "state"),
    user: path.join(install, "user"),
    uv: path.join(runtime, "uv", platform === "win32" ? "uv.exe" : "uv"),
    boot: path.join(install, "studio", "boot.py"),
  };
}

/** The command and environment that run boot.py on uv's own Python, as the zip's launchers do. */
export function bootCommand(l: Layout, args: string[]): { cmd: string; args: string[]; env: NodeJS.ProcessEnv } {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    UV_PYTHON_INSTALL_DIR: path.join(l.runtime, "python"),
    UV_CACHE_DIR: path.join(l.runtime, "cache", "uv"),
    UV_PYTHON_PREFERENCE: "only-managed",
    PYTHONUTF8: "1",
    PYTHONUNBUFFERED: "1",
  };
  // the shell's own Electron variables must not reach Python or the sessions it starts
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.MSPX_DESKTOP_MODE;
  return { cmd: l.uv, args: ["run", "--no-project", "--python", PYTHON, l.boot, ...args], env };
}
