// Claude Code on this computer: find it (the same places studio/sessions.py looks), install it with Anthropic's own
// installer, and sign it in. Every video is a Claude Code session on the member's own Claude plan.

import { execFile, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import type { ClaudeStatus } from "../shared/types";

const run = promisify(execFile);
const WIN = process.platform === "win32";

/** Where the installers put `claude`, in the order studio/sessions.py find_claude tries them. */
export function candidates(env: NodeJS.ProcessEnv = process.env, home = os.homedir(), platform = process.platform): string[] {
  const pathDirs = (env.PATH || env.Path || "").split(path.delimiter).filter(Boolean);
  if (platform === "win32") {
    const appdata = env.APPDATA || path.join(home, "AppData", "Roaming");
    const local = env.LOCALAPPDATA || path.join(home, "AppData", "Local");
    return [
      ...pathDirs.flatMap((d) => [path.join(d, "claude.exe"), path.join(d, "claude.cmd")]),
      path.join(home, ".local", "bin", "claude.exe"),
      path.join(appdata, "npm", "claude.cmd"),
      path.join(local, "Programs", "claude", "claude.exe"),
      path.join(home, ".claude", "local", "claude.exe"),
    ];
  }
  return [
    ...pathDirs.map((d) => path.join(d, "claude")),
    path.join(home, ".local", "bin", "claude"),
    "/opt/homebrew/bin/claude",
    "/usr/local/bin/claude",
    path.join(home, ".claude", "local", "claude"),
  ];
}

export function findClaude(): string | null {
  return candidates().find((c) => existsSync(c)) ?? null;
}

/** A .cmd shim can't be started directly on Windows. */
function command(exe: string, args: string[]): [string, string[]] {
  return exe.toLowerCase().endsWith(".cmd") ? ["cmd.exe", ["/c", exe, ...args]] : [exe, args];
}

let busy: ClaudeStatus["busy"] = null;
let log: string[] = [];
let lastError: string | null = null;

export async function status(): Promise<ClaudeStatus> {
  const exe = findClaude();
  const base: ClaudeStatus = { found: !!exe, path: exe, version: null, loggedIn: null, plan: null, busy, log: log.slice(-12), error: lastError };
  if (!exe) return base;
  try {
    const [c, a] = command(exe, ["--version"]);
    base.version = (await run(c, a, { timeout: 20_000, windowsHide: true })).stdout.trim().split(/\s/)[0] || null;
  } catch {
    /* an old or broken install still counts as found */
  }
  try {
    const [c, a] = command(exe, ["auth", "status", "--json"]);
    const out = (await run(c, a, { timeout: 20_000, windowsHide: true })).stdout;
    const j = JSON.parse(out) as { loggedIn?: boolean; subscriptionType?: string; authMethod?: string };
    base.loggedIn = !!j.loggedIn;
    base.plan = j.subscriptionType ?? null;
  } catch (e) {
    // `auth status` exits non-zero when signed out, with the JSON on stdout
    const out = (e as { stdout?: string }).stdout;
    try {
      base.loggedIn = !!JSON.parse(out ?? "").loggedIn;
    } catch {
      base.loggedIn = null;
    }
  }
  return base;
}

function stream(child: ReturnType<typeof spawn>, onChange: () => void): Promise<number> {
  const take = (b: Buffer) => {
    // the installers draw progress bars with escape codes; members see the words
    const text = b.toString("utf-8").replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "");
    log = [...log, ...text.split(/\r?\n|\r/).map((s) => s.trim()).filter(Boolean)].slice(-60);
    onChange();
  };
  child.stdout?.on("data", take);
  child.stderr?.on("data", take);
  return new Promise((resolve) => {
    child.on("error", (e) => {
      log.push(String(e.message));
      resolve(-1);
    });
    child.on("exit", (code) => resolve(code ?? -1));
  });
}

/** Anthropic's official installer: PowerShell on Windows, the shell script on a Mac. */
export async function install(onChange: (s: ClaudeStatus) => void): Promise<ClaudeStatus> {
  if (busy) return status();
  busy = "installing";
  log = [];
  lastError = null;
  const push = () => void status().then(onChange);
  push();
  const child = WIN
    ? spawn("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", "irm https://claude.ai/install.ps1 | iex"], { windowsHide: true })
    : spawn("/bin/bash", ["-c", "curl -fsSL https://claude.ai/install.sh | bash"]);
  const code = await stream(child, push);
  busy = null;
  if (code !== 0 || !findClaude()) lastError = "Claude Code did not install. Check the internet connection and try again.";
  const s = await status();
  onChange(s);
  return s;
}

/** `claude auth login` opens the browser; the page polls status() until it says signed in. */
export async function signIn(onChange: (s: ClaudeStatus) => void): Promise<ClaudeStatus> {
  const exe = findClaude();
  if (!exe) return status();
  if (busy) return status();
  busy = "signing-in";
  log = [];
  lastError = null;
  const [c, a] = command(exe, ["auth", "login"]);
  const child = spawn(c, a, { windowsHide: true });
  const push = () => void status().then(onChange);
  push();
  // The login waits for the browser; check every few seconds and stop when signed in or after 10 minutes.
  const started = Date.now();
  const done = stream(child, push);
  for (;;) {
    const finished = await Promise.race([done.then(() => true), new Promise<boolean>((r) => setTimeout(() => r(false), 3000))]);
    const s = await status();
    if (s.loggedIn || finished || Date.now() - started > 10 * 60_000) {
      if (!finished) child.kill();
      busy = null;
      if (!s.loggedIn) lastError = "Claude Code is not signed in yet. Try again, and finish the sign-in in the browser.";
      const end = await status();
      onChange(end);
      return end;
    }
    onChange(s);
  }
}
