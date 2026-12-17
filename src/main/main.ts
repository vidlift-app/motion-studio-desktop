// Motion Studio Pro X's desktop app for members: the install wizard on the first start, then the studio's window and
// tray. studio/boot.py (in the install folder) does the work; this process starts it, shows the page it serves, and
// stops it on Quit. (The owner's dev build runs dev.cjs instead: see main.cjs.)
//
//   wizard not finished, or <install>/studio/boot.py missing  -> the wizard (index.html)
//   otherwise                                                   -> the start-up page (waiting.html), then the studio
//
// Closing the window hides it: Claude keeps working and the tray icon opens it again. Quit stops everything.

import {
  app,
  BrowserWindow,
  type BrowserWindowConstructorOptions,
  clipboard,
  dialog,
  type IpcMainInvokeEvent,
  ipcMain,
  Menu,
  nativeImage,
  Notification,
  shell,
  Tray,
  type WebContents,
} from "electron";
import { appendFileSync, existsSync, mkdirSync, promises as fs } from "node:fs";
import path from "node:path";
import { fetchCatalog, forInstall, NoAccess } from "./catalog";
import * as claude from "./claude";
import { COMMUNITY_URL, DEFAULT_PLUGINS, TEST_RELEASES } from "./constants";
import { devicePoll, deviceStart } from "./github";
import { Installer, type Accounts } from "./install";
import { normalizeKey } from "./key";
import { activate, type Signed } from "./license";
import * as state from "./state";
import { Supervisor } from "./supervisor";
import type { AccessCheck, DevicePoll, FolderCheck, InstallPlan, InstallProgress, PluginChoice, ShellInfo, ShellStatus } from "../shared/types";

// --- before ready --------------------------------------------------------------------------------------------------

// The shell's small files apart from the studio's own folder (which on a Mac is ~/Library/Application Support/...).
app.setPath("userData", path.join(app.getPath("appData"), "Motion Studio Pro X Desktop"));
// No Mac keychain: without an Apple certificate every update is a new app to the keychain, which asks for a password.
if (process.platform === "darwin") app.commandLine.appendSwitch("use-mock-keychain");
if (process.platform === "win32") app.setAppUserModelId("io.vidlift.motionstudio");

const RENDERER = path.join(__dirname, "..", "renderer");
const PRELOAD = path.join(__dirname, "..", "preload", "preload.js");
const ICONS = path.join(app.getAppPath(), "icons");
const BACKGROUND = "#06080c";
const GB = 1024 ** 3;

let wizardWin: BrowserWindow | null = null;
let mainWin: BrowserWindow | null = null;
let tray: Tray | null = null;
let supervisor: Supervisor | null = null;
let quitting = false;
let toldAboutTray = false;
let studioUrl: string | null = null;
let status: ShellStatus = { mode: "starting", message: "Starting Motion Studio Pro X", log: [] };
let activity: { project?: string; status?: string; pending?: number }[] = [];

// the wizard's in-between values: kept in memory only
let token: string | null = null;
let login: string | null = null;
let githubId: number | null = null;
let signed: Signed | null = null;
let licenseKey: string | null = null;
let installRun: Promise<void> | null = null;
let installer: Installer | null = null;
let installSender: WebContents | null = null;

if (!app.requestSingleInstanceLock()) app.exit(0);
else if (process.argv.includes("--quit")) app.exit(0);
else {
  app.on("second-instance", (_e, argv) => (argv.includes("--quit") ? void quit(true) : showFront()));
  app.on("window-all-closed", () => undefined); // the tray keeps the app alive
  app.on("before-quit", (e) => {
    if (quitting) return;
    e.preventDefault();
    void quit(false);
  });
  app.whenReady().then(ready, fatal);
}

function fatal(e: unknown): void {
  logLine(`fatal: ${e instanceof Error ? e.stack : String(e)}`);
  dialog.showErrorBox("Motion Studio Pro X", `Motion Studio Pro X could not start: ${e instanceof Error ? e.message : String(e)}`);
  app.exit(1);
}

async function ready(): Promise<void> {
  Menu.setApplicationMenu(process.platform === "darwin" ? Menu.buildFromTemplate([{ role: "appMenu" }, { role: "editMenu" }, { role: "windowMenu" }]) : null);
  registerIpc();
  createTray();
  const s = state.load();
  if (s.setupDone && s.installDir && existsSync(path.join(s.installDir, "studio", "boot.py"))) {
    createMain();
    await startStudio();
  } else openWizard();
  setInterval(poll, 3000);
}

// --- windows -------------------------------------------------------------------------------------------------------

function chrome(extra: BrowserWindowConstructorOptions = {}): BrowserWindowConstructorOptions {
  return {
    show: false,
    title: "Motion Studio Pro X",
    icon: path.join(ICONS, "app.png"),
    backgroundColor: BACKGROUND,
    autoHideMenuBar: true,
    titleBarStyle: "hidden",
    ...(process.platform === "darwin" ? {} : { titleBarOverlay: { color: "#00000000", symbolColor: "#cdd6d0", height: 46 } }),
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, preload: PRELOAD, autoplayPolicy: 'no-user-gesture-required' },   // template previews play with sound on hover
    ...extra,
  };
}

function openWizard(): void {
  if (wizardWin) return void wizardWin.show();
  wizardWin = new BrowserWindow(chrome({ width: 980, height: 720, minWidth: 820, minHeight: 620 }));
  guard(wizardWin.webContents);
  wizardWin.once("ready-to-show", () => wizardWin?.show());
  wizardWin.loadFile(path.join(RENDERER, "index.html"));
  wizardWin.on("closed", () => {
    wizardWin = null;
    // closing the wizard before it finished: nothing to keep running
    if (!state.load().setupDone && !installRun) {
      quitting = true;
      app.quit();
    }
  });
}

function createMain(): void {
  const saved = state.load().windowBounds;
  mainWin = new BrowserWindow(chrome({ width: saved?.width ?? 1600, height: saved?.height ?? 960, x: saved?.x, y: saved?.y, minWidth: 1100, minHeight: 700 }));
  guard(mainWin.webContents);
  zoomKeys(mainWin.webContents);
  if (saved?.maximized) mainWin.maximize();
  // started at login: the tray only, until the member opens it
  if (!process.argv.includes("--hidden")) mainWin.once("ready-to-show", () => mainWin?.show());
  void showWaiting();
  mainWin.on("close", (e) => {
    saveBounds();
    if (quitting) return;
    e.preventDefault();
    mainWin?.hide();
    if (!toldAboutTray && tray && process.platform === "win32") {
      toldAboutTray = true;
      tray.displayBalloon({ title: "Motion Studio Pro X is still running", content: "Claude keeps working. Open it from this icon, or choose Quit there.", iconType: "none" });
    }
  });
  mainWin.on("closed", () => (mainWin = null));
  // a studio page that fails to load (the server restarting) shows the start-up page until it answers again
  mainWin.webContents.on("did-fail-load", (_e, _code, _desc, url, isMain) => {
    if (isMain && studioUrl && url.startsWith(studioUrl)) void showWaiting();
  });
}

// Zoom. Windows has no app menu, so nothing gave Ctrl + = - 0 their usual meaning: they are handled here, with Ctrl + the
// mouse wheel, in the steps a browser uses. The level is remembered, and the studio page shows it for a moment
// (studio/web/src/components/Zoom.jsx listens for the "mspx-zoom" event).
const ZOOM_STEPS = [0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2];

function zoomKeys(wc: WebContents): void {
  const apply = (factor: number) => {
    wc.setZoomFactor(factor);
    state.save({ zoom: factor });
    void wc.executeJavaScript(`window.dispatchEvent(new CustomEvent("mspx-zoom", { detail: ${Math.round(factor * 100)} }))`).catch(() => {});
  };
  const step = (dir: 1 | -1) => {
    const now = wc.getZoomFactor();
    const next = dir > 0 ? ZOOM_STEPS.find((f) => f > now + 0.001) : [...ZOOM_STEPS].reverse().find((f) => f < now - 0.001);
    apply(next ?? now);   // at the end of the range: show where it is
  };
  wc.on("before-input-event", (e, input) => {
    if (input.type !== "keyDown" || !(input.control || input.meta) || input.alt) return;
    if (input.key === "=" || input.key === "+") { e.preventDefault(); step(1); }
    else if (input.key === "-" || input.key === "_") { e.preventDefault(); step(-1); }
    else if (input.key === "0") { e.preventDefault(); apply(1); }
  });
  wc.on("zoom-changed", (_e, dir) => step(dir === "in" ? 1 : -1));
  wc.on("did-finish-load", () => {
    const z = state.load().zoom;
    if (z && Math.abs(z - wc.getZoomFactor()) > 0.001) wc.setZoomFactor(z);
  });
}

function saveBounds(): void {
  if (!mainWin || mainWin.isDestroyed()) return;
  const b = mainWin.getNormalBounds();
  state.save({ windowBounds: { ...b, maximized: mainWin.isMaximized() } });
}

function showFront(): void {
  if (wizardWin) return void (wizardWin.show(), wizardWin.focus());
  if (!mainWin) createMain();
  if (mainWin?.isMinimized()) mainWin.restore();
  mainWin?.show();
  mainWin?.focus();
}

async function showWaiting(): Promise<void> {
  if (!mainWin) return;
  await mainWin.loadFile(path.join(RENDERER, "waiting.html")).catch((e) => logLine(`waiting page: ${String(e)}`));
  sendStatus();
}

function setStatus(next: Partial<ShellStatus>): void {
  status = { ...status, ...next };
  sendStatus();
}

function sendStatus(): void {
  if (mainWin && !mainWin.isDestroyed()) mainWin.webContents.send("shell-status", status);
}

/** Links to anything but the studio itself open in the member's browser. */
function guard(wc: WebContents): void {
  const local = (u: string) => u.startsWith("file:") || /^http:\/\/(127\.0\.0\.1|localhost):\d+\//.test(u);
  wc.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) void shell.openExternal(url);
    return { action: "deny" };
  });
  wc.on("will-navigate", (e, url) => {
    if (!local(url)) {
      e.preventDefault();
      if (/^https?:/.test(url)) void shell.openExternal(url);
    }
  });
}

// --- the studio ----------------------------------------------------------------------------------------------------

async function startStudio(): Promise<void> {
  const dir = state.load().installDir;
  if (!dir) return openWizard();
  supervisor ??= new Supervisor(dir);
  setStatus({ mode: "starting", message: "Starting Motion Studio Pro X", log: [] });
  try {
    await supervisor.start({
      step(step, st, text) {
        if (step === "update" && st === "start") {
          if (studioUrl) void showWaiting();
          setStatus({ mode: "updating", message: text || "Installing an update" });
        } else if (step === "update" && st === "fail") setStatus({ mode: "updating", message: text });
        else if (st === "start") setStatus({ message: text });
        else if (st === "fail") setStatus({ message: text });
      },
      ready(port) {
        studioUrl = `http://127.0.0.1:${port}/`;
        setStatus({ mode: "starting", message: "Opening" });
        void mainWin?.loadURL(`${studioUrl}?desktop=1`);
      },
      exit(code, tail, why) {
        studioUrl = null;
        if (quitting) return;
        logLine(`boot.py ended (${code}): ${why ?? ""}`);
        if (mainWin) void showWaiting();
        setStatus({ mode: "error", message: why ? `${why.replace(/\.?$/, ".")}` : "It stopped unexpectedly.", log: tail });
      },
    });
  } catch (e) {
    setStatus({ mode: "error", message: e instanceof Error ? e.message : String(e), log: [] });
  }
}

// --- tray ----------------------------------------------------------------------------------------------------------

const IDLE = ["queued", "limited", "interrupted"];
const busyFilms = () => activity.filter((a) => !IDLE.includes(String(a.status)));

/** On a Mac the menu bar wants a small black "template" image (18 pt, @2x beside it) that macOS tints for a light or
 *  dark bar; a template has no colour, so "Claude needs you" is a dot. Windows keeps the coloured 32 px icons. */
function trayImage(needs: boolean): Electron.NativeImage {
  if (process.platform !== "darwin") return nativeImage.createFromPath(path.join(ICONS, needs ? "tray-attention.png" : "tray.png"));
  const img = nativeImage.createFromPath(path.join(ICONS, needs ? "trayAttentionTemplate.png" : "trayTemplate.png"));
  img.setTemplateImage(true);
  return img;
}

function createTray(): void {
  tray = new Tray(trayImage(false));
  tray.on("click", showFront);
  refreshTray();
}

function refreshTray(): void {
  if (!tray) return;
  const needs = activity.filter((a) => (a.pending ?? 0) > 0).length;
  const working = busyFilms().length;
  const paused = activity.filter((a) => a.status === "limited").length;
  tray.setImage(trayImage(needs > 0));
  tray.setToolTip(needs ? "Motion Studio Pro X: Claude needs you" : working ? "Motion Studio Pro X: Claude is working" : paused ? "Motion Studio Pro X: paused until your Claude usage limit resets" : "Motion Studio Pro X");
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: "Open Motion Studio Pro X", click: showFront },
    ...(working ? [{ label: needs ? "Claude needs you" : `Claude is working (${working})`, enabled: !!needs, click: showFront }] : []),
    ...(paused ? [{ label: `Paused on the usage limit (${paused})`, click: showFront }] : []),
    { type: "separator" as const },
    { label: "Quit", click: () => void quit(false) },
  ]));
}

// With the window hidden, the tray is how the member hears that Claude has stopped to ask them something.
async function poll(): Promise<void> {
  if (!studioUrl) return;
  let next: typeof activity;
  try {
    const r = await fetch(`${studioUrl}api/activity`, { signal: AbortSignal.timeout(2500) });
    if (!r.ok) return;
    next = (await r.json()) as typeof activity;
  } catch {
    return;
  }
  const before = new Set(activity.filter((a) => (a.pending ?? 0) > 0).map((a) => a.project));
  const fresh = next.filter((a) => (a.pending ?? 0) > 0 && !before.has(a.project));
  activity = next;
  refreshTray();
  if (fresh.length && !(mainWin?.isVisible() && mainWin.isFocused()) && Notification.isSupported()) {
    const n = new Notification({ title: "Claude needs you", body: "Motion Studio Pro X has a question waiting.", icon: path.join(ICONS, "app.png") });
    n.on("click", showFront);
    n.show();
  }
}

async function quit(force: boolean): Promise<void> {
  if (quitting) return;
  if (!force) {
    const running = busyFilms().length;
    const paused = activity.filter((a) => a.status === "limited").length;
    if (running || paused) {
      showFront();
      const { response } = await dialog.showMessageBox(mainWin ?? undefined!, {
        type: running ? "warning" : "info",
        buttons: ["Keep running", "Quit"],
        defaultId: 0,
        cancelId: 0,
        title: "Quit Motion Studio Pro X?",
        message: running
          ? `Claude is working on ${running === 1 ? "a video" : `${running} videos`}.`
          : `${paused === 1 ? "A video is" : `${paused} videos are`} waiting for your Claude usage limit to reset.`,
        detail: running
          ? "Quitting stops it. The conversation is saved and you can pick it up later."
          : "Claude carries on by itself after the reset, but only while the studio is running.",
      });
      if (response === 0) return;
    }
  }
  quitting = true;
  saveBounds();
  await supervisor?.stop().catch(() => undefined);
  tray?.destroy();
  app.exit(0);
}

// --- what the pages ask for ----------------------------------------------------------------------------------------

function handle(name: string, fn: (e: IpcMainInvokeEvent, ...args: any[]) => unknown): void {
  ipcMain.handle(`mspx:${name}`, async (e, ...args) => {
    if (!(e.senderFrame?.url ?? "").startsWith("file:")) throw new Error("not allowed");
    return fn(e, ...args);
  });
}

function registerIpc(): void {
  // the wizard's Plugins step: the catalog's plugins for the member's channel, else the studio's own list
  handle("plugins", async (_e, channel: string): Promise<PluginChoice[]> => {
    try {
      const cat = await fetchCatalog(token);
      const got = ((cat.channels?.[channel === "beta" ? "beta" : "stable"] ?? {}) as Record<string, any>).plugins as Record<string, any> | undefined;
      if (got && Object.keys(got).length) {
        const known = new Map(DEFAULT_PLUGINS.map((p) => [p.id, p]));
        const ids = [...new Set([...DEFAULT_PLUGINS.map((p) => p.id), ...Object.keys(got)])];
        return ids.map((id) => ({ id, name: got[id]?.name ?? known.get(id)?.name ?? id, line: got[id]?.line ?? known.get(id)?.line ?? "",
                                  recommended: !!(got[id]?.recommended ?? known.get(id)?.recommended) }));
      }
    } catch { /* not signed in yet, or offline: the studio's own list */ }
    return DEFAULT_PLUGINS;
  });
  handle("info", (): ShellInfo => ({
    platform: process.platform as ShellInfo["platform"],
    arch: process.arch,
    version: app.getVersion(),
    defaultInstallDir: state.defaultInstallDir(),
    state: state.load(),
    testMode: !!TEST_RELEASES,
    communityUrl: COMMUNITY_URL,
  }));

  handle("githubStart", () => {
    if (TEST_RELEASES) return { device_code: "test", user_code: "TEST-MODE", verification_uri: "https://github.com/login/device", interval: 1, expires_in: 900 };
    return deviceStart();
  });

  handle("githubPoll", async (_e, deviceCode: string): Promise<DevicePoll> => {
    if (TEST_RELEASES) {
      token = null;
      login = "test";
      state.save({ githubLogin: login });
      return { status: "ok", login };
    }
    const r = await devicePoll(String(deviceCode));
    if (r.status === "ok" && r.token) {
      token = r.token;
      login = r.login;
      githubId = r.id ?? null;
      state.save({ githubLogin: login });
      return { status: "ok", login: r.login };
    }
    const { token: _t, id: _i, ...rest } = r as typeof r & { token?: string; id?: number };
    return rest as DevicePoll;
  });

  handle("normalizeKey", (_e, raw: string) => normalizeKey(String(raw ?? "")));

  handle("checkAccess", (_e, key: string | null) => checkAccess(key ? normalizeKey(String(key)) : null));

  handle("chooseFolder", async (e, start?: string): Promise<string | null> => {
    const win = BrowserWindow.fromWebContents(e.sender);
    const opts: Electron.OpenDialogOptions = { title: "Where to install Motion Studio Pro X", defaultPath: start || undefined, properties: ["openDirectory", "createDirectory"] };
    const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
    return r.canceled || !r.filePaths.length ? null : r.filePaths[0];
  });

  handle("checkFolder", (_e, p: string) => checkFolder(String(p ?? "")));

  handle("claudeStatus", () => claude.status());
  handle("claudeInstall", (e) => claude.install((s) => e.sender.send("claude", s)));
  handle("claudeSignIn", (e) => claude.signIn((s) => e.sender.send("claude", s)));

  handle("install", (e, plan: InstallPlan) => install(e.sender, plan));

  handle("finish", async (_e, opts: { openAtLogin: boolean }) => {
    if (process.platform !== "linux") app.setLoginItemSettings({ openAtLogin: !!opts?.openAtLogin, args: ["--hidden"] });
    state.save({ setupDone: true });
    const w = wizardWin;
    createMain();
    await startStudio();
    wizardWin = null;
    w?.destroy();
  });

  handle("shellStatus", () => status);

  handle("retryStart", async () => {
    if (supervisor?.running) return;
    await startStudio();
  });

  handle("openLogs", async () => {
    const dir = state.load().installDir;
    if (!dir) return;
    const logs = path.join(dir, "state", "logs");
    await fs.mkdir(logs, { recursive: true }).catch(() => undefined);
    await shell.openPath(logs);
  });

  handle("openExternal", (_e, url: string) => {
    if (/^https:\/\//.test(String(url))) return shell.openExternal(String(url));
  });
  handle("copy", (_e, text: string) => clipboard.writeText(String(text ?? "")));
  handle("quit", () => quit(false));
}

/** After GitHub: the licence (when a key was given) and access to the releases, so a missing invite shows here, not
 * half-way through the install. */
async function checkAccess(key: string | null): Promise<AccessCheck> {
  licenseKey = key;
  signed = null;
  let licence: AccessCheck["licence"] = null;
  if (key && !TEST_RELEASES) {
    if (!token) licence = { ok: false, error: "no_token", canContinue: false, message: "Sign in with GitHub first." };
    else {
      const got = await activate(key, token, state.machineId(), app.getVersion());
      licence = got.result;
      signed = got.signed;
    }
  } else if (key && TEST_RELEASES) licence = { ok: true, status: "active", name: "Test mode" };
  let releases: AccessCheck["releases"];
  try {
    // access is what this step checks: a Beta-only catalog (the first testers) counts, and the install follows Beta
    const got = forInstall(await fetchCatalog(token), state.load().channel, login);
    const entry = got?.entry;
    releases = entry ? { ok: true, version: entry.version, name: String(entry.name ?? entry.version) + (got.channel === "beta" ? " (Beta)" : "") }
      : { ok: false, message: "Motion Studio Pro X isn't out for every member yet: it's in Beta, for invited testers." };
  } catch (e) {
    releases = { ok: false, message: e instanceof NoAccess || e instanceof Error ? e.message : String(e) };
  }
  return { login: login ?? "", licence, releases };
}

async function install(sender: WebContents, plan: InstallPlan): Promise<void> {
  installSender = sender;
  if (installRun) {
    if (installer) sender.send("progress", installer.progress);
    return installRun;
  }
  const check = await checkFolder(plan.installDir);
  if (!check.ok) throw new Error(check.message ?? "Pick another folder.");
  state.save({ installDir: check.path, channel: plan.channel === "beta" ? "beta" : "stable" });
  supervisor = null;
  const accounts: Accounts = {
    token,
    login,
    githubId,
    licenseKey: plan.licenseKey ? normalizeKey(plan.licenseKey) : licenseKey,
    signed: signed && signed.key === (plan.licenseKey ? normalizeKey(plan.licenseKey) : licenseKey) ? signed : null,
    machineId: state.machineId(),
  };
  installer = new Installer({ ...plan, installDir: check.path }, accounts, (p: InstallProgress) => {
    if (installSender && !installSender.isDestroyed()) installSender.send("progress", p);
  });
  installRun = installer.run().finally(() => {
    installRun = null;
  });
  return installRun;
}

const OURS = new Set(["studio", "styles", "runtime", "state", "user", "claude.md", "version", "version_name", "install-manifest.json",
  "start motion studio.cmd", "start motion studio.command", "start.sh", ".ds_store", "desktop.ini", "thumbs.db"]);

async function checkFolder(p: string): Promise<FolderCheck> {
  const dir = p ? path.resolve(p) : "";
  if (!p || !path.isAbsolute(p)) return { path: dir, ok: false, freeGb: null, message: "Pick a folder." };
  const st = await fs.stat(dir).catch(() => null);
  if (st && !st.isDirectory()) return { path: dir, ok: false, freeGb: null, message: "That is a file, not a folder. Pick a folder." };
  if (/[\\/](OneDrive|Dropbox|Google Drive|iCloud Drive)([\\/]|$)/i.test(dir)) {
    return { path: dir, ok: false, freeGb: null, message: "Not inside OneDrive, Dropbox or another synced folder: it would try to upload gigabytes. Pick another folder." };
  }
  if (st) {
    const foreign = (await fs.readdir(dir)).filter((n) => !OURS.has(n.toLowerCase()));
    if (foreign.length) return { path: dir, ok: false, freeGb: null, message: "This folder already has other files in it. Pick an empty folder, or a new one." };
  }
  let probe = dir;
  while (!(await fs.stat(probe).then((s) => s.isDirectory(), () => false))) {
    const up = path.dirname(probe);
    if (up === probe) return { path: dir, ok: false, freeGb: null, message: "That drive isn't available. Pick another folder." };
    probe = up;
  }
  const test = path.join(probe, `.mspx-write-test-${process.pid}`);
  try {
    await fs.writeFile(test, "ok");
    await fs.rm(test, { force: true });
  } catch {
    return { path: dir, ok: false, freeGb: null, message: "Motion Studio Pro X can't write to this folder. Pick another one." };
  }
  let freeGb: number | null = null;
  try {
    const s = await fs.statfs(probe);
    freeGb = Math.round(((Number(s.bavail) * Number(s.bsize)) / GB) * 10) / 10;
  } catch {
    /* unknown */
  }
  if (freeGb !== null && freeGb < 6) return { path: dir, ok: false, freeGb, message: `Only ${freeGb} GB free on this drive. The studio needs about 6 GB, and videos need more.` };
  return { path: dir, ok: true, freeGb, message: freeGb !== null && freeGb < 25 ? "Less than 25 GB free: enough to install, but videos take space too." : null };
}

function logLine(text: string): void {
  try {
    const dir = app.getPath("userData");
    mkdirSync(dir, { recursive: true });
    appendFileSync(path.join(dir, "shell.log"), `${new Date().toISOString()} ${text}\n`);
  } catch {
    /* logging never takes the app down */
  }
}

