// Runs the installed studio: studio/boot.py on uv's own Python, in the install folder. boot.py applies a staged update,
// keeps the runtime in step and starts the server, restarting it by itself after an update (exit code 75 inside it).
// This process only reads its @@ lines, waits for "ready", and stops it on Quit.

import { ChildProcess, spawn, spawnSync } from "node:child_process";
import { promises as fs } from "node:fs";
import net from "node:net";
import path from "node:path";
import { bootCommand, layout, parseLine, type Layout } from "./boot";
import { FIRST_PORT, LAST_PORT } from "./constants";

export interface Events {
  /** A step boot.py reported: "update" while an update installs, the runtime's parts, or a failure. */
  step(step: string, state: string, text: string): void;
  ready(port: number): void;
  /** boot.py ended (not by Quit): its exit code and the last lines of its log. */
  exit(code: number | null, tail: string[], why: string | null): void;
}

export function isFree(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const probe = net.createServer();
    probe.once("error", () => resolve(false));
    probe.listen(port, "127.0.0.1", () => probe.close(() => resolve(true)));
  });
}

/** The first free port of the studio's range. Never one another studio already holds: that could be the owner's dev
 * build or another install, and its window would show the wrong films. */
export async function freePort(): Promise<number | null> {
  for (let p = FIRST_PORT; p <= LAST_PORT; p++) if (await isFree(p)) return p;
  return null;
}

export async function whoami(port: number): Promise<{ app?: string; version?: string; run?: string } | null> {
  try {
    const r = await fetch(`http://127.0.0.1:${port}/api/whoami`, { signal: AbortSignal.timeout(1500) });
    return r.ok ? ((await r.json()) as { app?: string }) : null;
  } catch {
    return null;
  }
}

/** The end of boot.py's log and of the server's (where a Python error shows), for the page and for support. Only
 * boot.py's own timestamped lines: the long tool output it records (npm, uv) says nothing about a stop. */
export async function logTail(l: Layout): Promise<string[]> {
  const out: string[] = [];
  const read = async (f: string) => (await fs.readFile(path.join(l.state, "logs", f), "utf-8").catch(() => "")).split(/\r?\n/).filter(Boolean);
  const boot = (await read("boot.log")).filter((s) => /^\d{4}-\d\d-\d\d /.test(s)).slice(-8);
  const server = (await read("server.log")).slice(-20);
  if (boot.length) out.push("--- boot.log", ...boot);
  if (server.length) out.push("--- server.log", ...server);
  return out;
}

export class Supervisor {
  readonly l: Layout;
  private child: ChildProcess | null = null;
  private stopping = false;
  port: number | null = null;

  constructor(install: string) {
    this.l = layout(install);
  }

  get running(): boolean {
    return !!this.child && this.child.exitCode === null;
  }

  async start(ev: Events): Promise<void> {
    if (this.running) return;
    this.stopping = false;
    const port = await freePort();
    if (!port) throw new Error(`No free port between ${FIRST_PORT} and ${LAST_PORT}. Quit another copy of the studio and try again.`);
    this.port = port;
    const { cmd, args, env } = bootCommand(this.l, ["--port", String(port), "--progress", "json"]);
    const child = spawn(cmd, args, { cwd: this.l.install, env, windowsHide: true });
    this.child = child;
    let buf = "";
    let why: string | null = null;
    child.stdout?.on("data", (b: Buffer) => {
      buf += b.toString("utf-8");
      const lines = buf.split(/\r?\n/);
      buf = lines.pop() ?? "";
      for (const line of lines) {
        const got = parseLine(line);
        if (!got || got.kind === "text") continue;
        if (got.kind === "ready") ev.ready(got.port);
        else {
          if (got.state === "fail" && got.text) why = got.text;
          ev.step(got.step, got.state, got.text);
        }
      }
    });
    child.stderr?.on("data", () => undefined);
    child.on("error", (e) => ev.exit(null, [], `Python could not start: ${e.message}`));
    child.on("exit", async (code) => {
      if (this.child === child) this.child = null;
      if (!this.stopping) ev.exit(code, await logTail(this.l), why);
    });
  }

  /** Quit: the studio stops its Claude sessions cleanly (/api/desktop/quit), then boot.py ends. The whole tree is
   * ended after 8 s if anything is still running. */
  async stop(): Promise<void> {
    const child = this.child;
    if (!child || child.exitCode !== null) return;
    this.stopping = true;
    if (this.port) {
      await fetch(`http://127.0.0.1:${this.port}/api/desktop/quit`, {
        method: "POST",
        headers: { "X-MSPX-Desktop": "1", "Content-Type": "application/json" },
        body: "{}",
        signal: AbortSignal.timeout(3000),
      }).catch(() => undefined);
    }
    const ended = await Promise.race([
      new Promise<boolean>((r) => child.once("exit", () => r(true))),
      new Promise<boolean>((r) => setTimeout(() => r(false), 8000)),
    ]);
    if (!ended && child.pid) killTree(child.pid);
  }
}

export function killTree(pid: number): void {
  if (process.platform === "win32") spawnSync("taskkill", ["/PID", String(pid), "/T", "/F"], { windowsHide: true });
  else {
    try {
      process.kill(pid, "SIGTERM");
    } catch {
      /* gone */
    }
  }
}
