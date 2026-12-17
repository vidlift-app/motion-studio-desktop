// The first install, in order, every step on the page as it happens:
//   folders   the install folder and user/
//   uv        the Python installer (pinned, checked against its SHA-256)
//   release   the signed release list, then the newest Motion Studio Pro X zip, unpacked into the install folder
//   accounts  the GitHub sign-in, licence and channel, written where the studio reads them (user/)
//   python, node, ffmpeg, packages, browser   studio/boot.py --setup-only, line by line
// A step that fails on the network is tried again, counting down on the page; only what trying again can't fix ends
// the install, saying why.

import { spawn } from "node:child_process";
import { promises as fs } from "node:fs";
import path from "node:path";
import extract from "extract-zip";
import { download, fetchCatalog, forInstall, NoAccess } from "./catalog";
import { UV_ASSETS, UV_VERSION } from "./constants";
import { bootCommand, layout, parseLine, type Layout } from "./boot";
import { machineId, writeLicense, type Signed } from "./license";
import type { InstallPlan, InstallProgress, StepRow } from "../shared/types";

class Final extends Error {}

export const STEPS: [string, string][] = [
  ["folders", "Making the folders"],
  ["uv", "The Python installer"],
  ["release", "Motion Studio Pro X"],
  ["accounts", "Your sign-ins"],
  ["python", "Python and its packages"],
  ["node", "Node.js"],
  ["ffmpeg", "FFmpeg"],
  ["packages", "The video engine"],
  ["browser", "The renderer"],
];

export interface Accounts {
  token: string | null;
  login: string | null;
  githubId: number | null;
  licenseKey: string | null;
  signed: Signed | null;
  machineId: string;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const exists = (p: string) => fs.stat(p).then(() => true, () => false);

export class Installer {
  private p: InstallProgress = {
    steps: STEPS.map(([id, label]) => ({ id, label, state: "waiting", text: "", pct: null })),
    log: [],
    error: null,
    finished: false,
  };
  private readonly l: Layout;
  /** The member's choice, or Beta when Stable has nothing yet (release()). */
  private channel: "stable" | "beta";

  constructor(
    private readonly plan: InstallPlan,
    private readonly accounts: Accounts,
    private readonly emit: (p: InstallProgress) => void,
  ) {
    this.l = layout(plan.installDir);
    this.channel = plan.channel === "beta" ? "beta" : "stable";
  }

  get progress(): InstallProgress {
    return this.p;
  }

  private row(id: string, patch: Partial<StepRow>): void {
    this.p = { ...this.p, steps: this.p.steps.map((s) => (s.id === id ? { ...s, ...patch } : s)) };
    this.emit(this.p);
  }

  log(line: string): void {
    const lines = line.split(/\r?\n/).filter((s) => s.trim());
    if (!lines.length) return;
    this.p = { ...this.p, log: [...this.p.log, ...lines].slice(-200) };
    this.emit(this.p);
  }

  private async again<T>(id: string, what: string, fn: () => Promise<T>, tries = 6): Promise<T> {
    for (let n = 1; ; n++) {
      try {
        return await fn();
      } catch (e) {
        if (e instanceof Final || e instanceof NoAccess || n >= tries) throw e;
        const why = `${what}: ${e instanceof Error ? e.message : String(e)}`;
        this.log(`! ${why}`);
        for (let s = Math.min(60, 5 * 2 ** (n - 1)); s > 0; s--) {
          this.row(id, { text: `${why}. Trying again in ${s} s`, pct: null });
          await sleep(1000);
        }
      }
    }
  }

  async run(): Promise<void> {
    let current = "folders";
    try {
      current = "folders";
      await this.folders();
      current = "uv";
      await this.uv();
      current = "release";
      await this.release();
      current = "accounts";
      await this.writeAccounts();
      current = "python";
      await this.setup((id) => (current = id));
      this.p = { ...this.p, finished: true };
      this.emit(this.p);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      this.log(`x ${msg}`);
      this.row(current, { state: "failed", text: msg });
      this.p = { ...this.p, error: msg };
      this.emit(this.p);
      throw e;
    }
  }

  private async folders(): Promise<void> {
    this.row("folders", { state: "running", text: this.l.install });
    for (const d of [this.l.install, this.l.runtime, this.l.user]) await fs.mkdir(d, { recursive: true });
    this.row("folders", { state: "done", text: this.l.install });
  }

  private async uv(): Promise<void> {
    if (await exists(this.l.uv)) return this.row("uv", { state: "done", text: "Already here" });
    const asset = UV_ASSETS[`${process.platform}-${process.arch}`];
    if (!asset) throw new Final(`This computer (${process.platform} ${process.arch}) is not supported yet.`);
    this.row("uv", { state: "running", text: `Downloading uv ${UV_VERSION}` });
    const dir = path.dirname(this.l.uv);
    await fs.mkdir(dir, { recursive: true });
    const archive = path.join(dir, path.basename(asset.url));
    await this.again("uv", "Downloading the Python installer", () =>
      download(asset.url, null, archive, asset.sha256, (f) => this.row("uv", { pct: Math.round(f * 100) })),
    );
    if (archive.endsWith(".zip")) await extract(archive, { dir });
    else await this.exec("tar", ["-xzf", archive, "-C", dir, "--strip-components", "1"]);
    await fs.rm(archive, { force: true });
    if (process.platform !== "win32") await fs.chmod(this.l.uv, 0o755);
    this.row("uv", { state: "done", text: "Ready", pct: null });
  }

  private async release(): Promise<void> {
    const installed = (await exists(path.join(this.l.state, "install.json"))) || (await exists(path.join(this.l.install, "install-manifest.json")));
    if (installed && (await exists(this.l.boot))) return this.row("release", { state: "done", text: "Already here" });
    this.row("release", { state: "running", text: "Reading the release list" });
    const catalog = await this.again("release", "Reading the release list", () => fetchCatalog(this.accounts.token));
    const got = forInstall(catalog, this.plan.channel, this.accounts.login);
    if (!got) throw new Final("Motion Studio Pro X isn't out for every member yet: it's in Beta, for invited testers.");
    const entry = got.entry;
    if (got.channel !== this.plan.channel) this.log("Stable has no release yet: installing the Beta, which then gets Beta updates");
    this.channel = got.channel;
    const name = `Motion Studio Pro X ${entry.name || entry.version}`;
    const archive = path.join(this.l.runtime, "cache", "downloads", entry.file);
    await this.again("release", `Downloading ${name}`, () => {
      this.row("release", { text: `Downloading ${name}`, pct: 0 });
      return download(entry.asset, this.accounts.token, archive, entry.sha256, (f) => this.row("release", { pct: Math.round(f * 100) }));
    });
    this.row("release", { text: "Unpacking", pct: null });
    // straight into the install folder: the zip has studio/, styles/ and install-manifest.json at its root, which
    // boot.py adopts as state/install.json on its first start
    await extract(archive, { dir: this.l.install });
    await fs.rm(archive, { force: true });
    if (!(await exists(this.l.boot))) throw new Final("The download has no studio/boot.py. Try again later.");
    this.row("release", { state: "done", text: name });
  }

  private async writeAccounts(): Promise<void> {
    this.row("accounts", { state: "running", text: "" });
    const a = this.accounts;
    const user = this.l.user;
    if (a.token) {
      await fs.writeFile(path.join(user, "github.json"), JSON.stringify({ token: a.token, login: a.login, id: a.githubId }), { mode: 0o600 });
    }
    await writeLicense(user, a.licenseKey, a.signed);
    // the id the licence step used, unless this folder already has one from an earlier install
    if (!(await exists(path.join(user, "machine-id")))) await fs.writeFile(path.join(user, "machine-id"), a.machineId);
    else await machineId(user);
    await fs.writeFile(path.join(user, "update-channel.json"), JSON.stringify({ channel: this.channel }, null, 2));
    // the plugins the member ticked: the studio installs them at its first start (studio/plugin_store.py, _seed)
    if (Array.isArray(this.plan.plugins)) await fs.writeFile(path.join(user, "plugins-choice.json"), JSON.stringify({ chosen: this.plan.plugins }, null, 2));
    const said = [a.login ? `GitHub ${a.login}` : null, a.licenseKey ? "licence key" : null, `${this.channel === "beta" ? "Beta" : "Stable"} updates`];
    this.row("accounts", { state: "done", text: said.filter(Boolean).join(" · ") });
  }

  /** boot.py --setup-only: it prints one @@ line per step; the rows follow them. */
  private async setup(onStep: (id: string) => void): Promise<void> {
    const { cmd, args, env } = bootCommand(this.l, ["--setup-only", "--progress", "json"]);
    for (let attempt = 1; ; attempt++) {
      const failed = await new Promise<string | null>((resolve) => {
        const child = spawn(cmd, args, { cwd: this.l.install, env, windowsHide: true });
        let err: string | null = null;
        let buf = "";
        const take = (b: Buffer) => {
          buf += b.toString("utf-8");
          const lines = buf.split(/\r?\n/);
          buf = lines.pop() ?? "";
          for (const line of lines) {
            const got = parseLine(line);
            if (!got) continue;
            if (got.kind === "text") this.log(got.text);
            else if (got.kind === "step") {
              if (got.step === "setup") {
                if (got.state === "fail") err = got.text;
                continue;
              }
              if (!this.p.steps.some((s) => s.id === got.step)) continue;
              onStep(got.step);
              if (got.state === "start") this.row(got.step, { state: "running", text: got.text, pct: null });
              else if (got.state === "progress") this.row(got.step, { text: got.text, pct: got.pct });
              else if (got.state === "done") this.row(got.step, { state: "done", text: got.text, pct: null });
              else if (got.state === "skip") this.row(got.step, { state: "done", text: "Already here", pct: null });
              else if (got.state === "fail") err = got.text;
            }
          }
        };
        child.stdout.on("data", take);
        child.stderr.on("data", (b: Buffer) => this.log(b.toString("utf-8")));
        child.on("error", (e) => resolve(`Python could not start: ${e.message}`));
        child.on("exit", (code) => resolve(code === 0 ? null : err || `Setup stopped (code ${code}). See ${path.join(this.l.state, "logs", "boot.log")}.`));
      });
      if (!failed) break;
      if (attempt >= 3) throw new Error(failed);
      const running = this.p.steps.find((s) => s.state === "running")?.id ?? "python";
      this.log(`! ${failed}`);
      for (let s = 10 * attempt; s > 0; s--) {
        this.row(running, { text: `${failed}. Trying again in ${s} s`, pct: null });
        await sleep(1000);
      }
    }
    for (const s of this.p.steps) if (s.state === "waiting") this.row(s.id, { state: "done", text: "Already here" });
  }

  private exec(cmd: string, args: string[]): Promise<void> {
    return new Promise((resolve, reject) => {
      const c = spawn(cmd, args, { windowsHide: true });
      c.on("error", reject);
      c.on("exit", (code) => (code === 0 ? resolve() : reject(new Error(`${cmd} failed (${code})`))));
    });
  }
}
