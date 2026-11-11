// The shell's own small state, in Electron's userData folder (never the install folder): where the studio is
// installed, whether the wizard finished, the window's place. The GitHub token is not kept here: the install writes
// it into <install>/user/github.json, where the studio's updater reads it.

import { app } from "electron";
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { ShellState } from "../shared/types";

const DEFAULTS: ShellState = { installDir: null, setupDone: false, githubLogin: null, channel: "stable", windowBounds: null };

const file = (): string => path.join(app.getPath("userData"), "shell-state.json");

let cache: (ShellState & { machineId?: string }) | null = null;

export function load(): ShellState & { machineId?: string } {
  if (cache) return cache;
  try {
    cache = { ...DEFAULTS, ...(JSON.parse(readFileSync(file(), "utf-8")) as Partial<ShellState>) };
  } catch {
    cache = { ...DEFAULTS };
  }
  return cache;
}

export function save(patch: Partial<ShellState & { machineId: string }>): ShellState {
  cache = { ...load(), ...patch };
  mkdirSync(path.dirname(file()), { recursive: true });
  const tmp = `${file()}.tmp`;
  writeFileSync(tmp, JSON.stringify(cache, null, 2));
  renameSync(tmp, file());
  return cache;
}

/** One id for this computer's install, made before the install folder exists (the licence step needs it). */
export function machineId(): string {
  const s = load();
  if (s.machineId) return s.machineId;
  const id = randomUUID();
  save({ machineId: id });
  return id;
}

/** %LOCALAPPDATA%\MotionStudioProX on Windows, ~/Library/Application Support/MotionStudioProX on a Mac. */
export function defaultInstallDir(platform = process.platform, env: NodeJS.ProcessEnv = process.env, home = os.homedir()): string {
  if (platform === "win32") return path.join(env.LOCALAPPDATA || path.join(home, "AppData", "Local"), "MotionStudioProX");
  if (platform === "darwin") return path.join(home, "Library", "Application Support", "MotionStudioProX");
  return path.join(home, ".local", "share", "MotionStudioProX");
}
