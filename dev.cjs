// The owner's dev build (this repo): the studio window exactly as before the installer existed. main.cjs loads it.
// Motion Studio Pro X as a desktop app: its own window and profile, and a tray icon that keeps it running.
// Closing the window only hides it, so Claude keeps working. Quit in the tray menu is what stops everything.
// This file owns the window and the tray. Everything else stays in studio/server.py, which it starts and shows.
const { app, BrowserWindow, Menu, Notification, Tray, dialog, nativeImage, shell } = require("electron");
// The window's own profile (its saved page settings, the single-instance lock) stays where it always was: package.json
// now has a productName for the installer, which would otherwise move it to "Motion Studio Pro X".
app.setPath("userData", require("node:path").join(app.getPath("appData"), "motion-studio-pro-x-desktop"));
const { spawn, spawnSync } = require("node:child_process");
const fs = require("node:fs");
const http = require("node:http");
const net = require("node:net");
const path = require("node:path");

// Clear of everything VidLift uses (4600, 5173, 8000, 8765, 8791, 8799). If this port is taken the app moves up the range;
// it only ever connects to a server that says it is Motion Studio, so it can't attach to another app.
const FIRST_PORT = 18810, LAST_PORT = 18829;
let PORT = Number(process.env.MSP_PORT || FIRST_PORT);
let URL_HOME = `http://127.0.0.1:${PORT}/`;
const STUDIO = path.resolve(__dirname, "..");
const ICONS = path.join(__dirname, "icons");

let win = null, tray = null, server = null, quitting = false, toldAboutTray = false, activity = [];

const get = (url) =>
  new Promise((resolve) => {
    const req = http.get(url, { timeout: 1500 }, (res) => {
      let body = "";
      res.on("data", (d) => (body += d));
      res.on("end", () => resolve({ status: res.statusCode, body }));
    });
    req.on("error", () => resolve(null));
    req.on("timeout", () => { req.destroy(); resolve(null); });
  });

const isStudio = async (port) => {
  const res = await get(`http://127.0.0.1:${port}/api/whoami`);
  try { return JSON.parse(res?.body ?? "").app === "motion-studio-pro-x"; } catch { return false; }
};

const isFree = (port) =>
  new Promise((resolve) => {
    const probe = net.createServer();
    probe.once("error", () => resolve(false));
    probe.listen(port, "127.0.0.1", () => probe.close(() => resolve(true)));
  });

/** The first port in the range that is already ours, or else free. */
async function choosePort() {
  if (process.env.MSP_PORT) return { port: PORT, running: await isStudio(PORT) };
  for (let port = FIRST_PORT; port <= LAST_PORT; port++) {
    if (await isStudio(port)) return { port, running: true };
    if (await isFree(port)) return { port, running: false };
  }
  return null;
}

async function startServer() {
  const found = await choosePort();
  if (!found) return dialog.showErrorBox("Motion Studio Pro X", `No free port between ${FIRST_PORT} and ${LAST_PORT}.`);
  PORT = found.port;
  URL_HOME = `http://127.0.0.1:${PORT}/`;
  if (found.running) return;                                    // already running: use it
  server = spawn(process.env.MSP_PYTHON || "python", [path.join(STUDIO, "server.py"), "--port", String(PORT)], { cwd: path.dirname(STUDIO), windowsHide: true, stdio: "ignore" });
  server.on("error", (e) => dialog.showErrorBox("Motion Studio Pro X", `Python could not start the studio: ${e.message}`));
  for (let i = 0; i < 60; i++) {
    if (await get(`${URL_HOME}api/templates`)) return;
    await new Promise((r) => setTimeout(r, 250));
  }
  dialog.showErrorBox("Motion Studio Pro X", "The studio did not start.");
}

function show() {
  if (!win) return createWindow();
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

// Windows: the taskbar takes a window's icon from the Start-menu shortcut that carries the app's id. Without one, this
// dev app (electron.exe under our own id) shows Electron's atom, so it keeps a shortcut of its own, with the green X.
// It also starts the app from the Start menu. Members' installs get theirs from the installer.
function startMenuShortcut() {
  if (process.platform !== "win32") return;
  const lnk = path.join(app.getPath("appData"), "Microsoft", "Windows", "Start Menu", "Programs", "Motion Studio Pro X (dev).lnk");
  const want = { target: process.execPath, args: `"${__dirname}"`, cwd: __dirname, icon: path.join(ICONS, "app.ico"), iconIndex: 0,
                 appUserModelId: "com.motionstudio.prox", description: "Motion Studio Pro X" };
  try {
    const have = fs.existsSync(lnk) ? shell.readShortcutLink(lnk) : null;
    if (have && have.target === want.target && have.icon === want.icon && have.appUserModelId === want.appUserModelId) return;
    shell.writeShortcutLink(lnk, have ? "replace" : "create", want);
  } catch { /* the taskbar keeps Electron's icon */ }
}

// Zoom, as in the member's app (src/main/main.ts zoomKeys; keep the two alike). Electron's default menu here zooms in on
// Ctrl + Shift + = only, so plain Ctrl + = / Ctrl + + did nothing: the keys are handled here instead, in a browser's steps,
// remembered in zoom.json, and the studio page shows the new level for a moment (web/src/components/Zoom.jsx).
const ZOOM_STEPS = [0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2];
const ZOOM_FILE = () => path.join(app.getPath("userData"), "zoom.json");

function zoomKeys(wc) {
  const apply = (factor) => {
    wc.setZoomFactor(factor);
    try { fs.writeFileSync(ZOOM_FILE(), JSON.stringify({ zoom: factor })); } catch { /* remembered next time, maybe */ }
    wc.executeJavaScript(`window.dispatchEvent(new CustomEvent("mspx-zoom", { detail: ${Math.round(factor * 100)} }))`).catch(() => {});
  };
  const step = (dir) => {
    const now = wc.getZoomFactor();
    const next = dir > 0 ? ZOOM_STEPS.find((f) => f > now + 0.001) : [...ZOOM_STEPS].reverse().find((f) => f < now - 0.001);
    apply(next ?? now);
  };
  wc.on("before-input-event", (e, input) => {
    if (input.type !== "keyDown" || !(input.control || input.meta) || input.alt) return;
    if (input.key === "=" || input.key === "+") { e.preventDefault(); step(1); }
    else if (input.key === "-" || input.key === "_") { e.preventDefault(); step(-1); }
    else if (input.key === "0") { e.preventDefault(); apply(1); }
  });
  wc.on("zoom-changed", (_e, dir) => step(dir === "in" ? 1 : -1));
  wc.on("did-finish-load", () => {
    let z = 1;
    try { z = JSON.parse(fs.readFileSync(ZOOM_FILE(), "utf8")).zoom || 1; } catch { /* first start */ }
    if (Math.abs(z - wc.getZoomFactor()) > 0.001) wc.setZoomFactor(z);
  });
}

function createWindow() {
  win = new BrowserWindow({
    width: 1600, height: 960, minWidth: 1100, minHeight: 700, show: false, title: "Motion Studio Pro X", icon: path.join(ICONS, "app.png"),
    backgroundColor: "#0a0c0b", autoHideMenuBar: true, titleBarStyle: "hidden", titleBarOverlay: { color: "#00000000", symbolColor: "#cdd6d0", height: 46 },
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, autoplayPolicy: 'no-user-gesture-required' },   // template previews play with sound on hover
  });
  win.once("ready-to-show", () => win.show());
  win.loadURL(`${URL_HOME}?desktop=1`);
  win.webContents.setWindowOpenHandler(({ url }) => { shell.openExternal(url); return { action: "deny" }; });  // links open in the browser
  win.webContents.on("will-navigate", (e, url) => { if (!url.startsWith(URL_HOME)) { e.preventDefault(); shell.openExternal(url); } });
  zoomKeys(win.webContents);
  win.on("close", (e) => {
    if (quitting) return;
    e.preventDefault();
    win.hide();
    if (!toldAboutTray) {
      toldAboutTray = true;
      tray.displayBalloon({ title: "Motion Studio Pro X is still running", content: "Claude keeps working. Open it from this icon, or choose Quit there.", iconType: "none" });
    }
  });
  win.on("closed", () => (win = null));
}

function stopServer() {
  if (!server || server.exitCode !== null) return;
  // the whole tree: the server and every Claude session it started
  if (process.platform === "win32") spawnSync("taskkill", ["/PID", String(server.pid), "/T", "/F"], { windowsHide: true });
  else server.kill();
}

// Films Claude is on right now. Queued, paused and interrupted films are in the list too, but nothing is running for them.
const IDLE = ["queued", "limited", "interrupted"];
const busyFilms = () => activity.filter((a) => !IDLE.includes(a.status));

async function quit() {
  const running = busyFilms().length, paused = activity.filter((a) => a.status === "limited").length;
  if (running) {
    if (win) show();
    const { response } = await dialog.showMessageBox(win ?? undefined, {
      type: "warning", buttons: ["Keep running", "Quit"], defaultId: 0, cancelId: 0, title: "Quit Motion Studio Pro X?",
      message: `Claude is working on ${running === 1 ? "a video" : `${running} videos`}.`, detail: "Quitting stops it. The conversation is saved and you can pick it up later.",
    });
    if (response === 0) return;
  } else if (paused) {
    if (win) show();
    const { response } = await dialog.showMessageBox(win ?? undefined, {
      type: "info", buttons: ["Keep running", "Quit"], defaultId: 0, cancelId: 0, title: "Quit Motion Studio Pro X?",
      message: `${paused === 1 ? "A video is" : `${paused} videos are`} waiting for your Claude usage limit to reset.`,
      detail: "Claude carries on by itself after the reset, but only while the studio is running. If you quit, it carries on the next time you open the studio.",
    });
    if (response === 0) return;
  }
  quitting = true;
  stopServer();
  app.quit();
}

function refreshTray() {
  const needs = activity.filter((a) => a.pending > 0).length, working = busyFilms().length, paused = activity.filter((a) => a.status === "limited").length;
  tray.setImage(nativeImage.createFromPath(path.join(ICONS, needs ? "tray-attention.png" : "tray.png")));
  tray.setToolTip(needs ? "Motion Studio Pro X: Claude needs you" : working ? "Motion Studio Pro X: Claude is working" : paused ? "Motion Studio Pro X: paused until your Claude usage limit resets" : "Motion Studio Pro X");
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: "Open Motion Studio Pro X", click: show },
    ...(working ? [{ label: needs ? "Claude needs you" : `Claude is working (${working})`, enabled: !!needs, click: show }] : []),
    ...(paused ? [{ label: `Paused on the usage limit (${paused})`, click: show }] : []),
    { type: "separator" },
    { label: "Quit", click: quit },
  ]));
}

// With the window hidden, the tray is how the user hears that Claude has stopped to ask them something.
async function poll() {
  const res = await get(`${URL_HOME}api/activity`);
  if (!res || res.status !== 200) return;
  let next;
  try { next = JSON.parse(res.body); } catch { return; }
  const waitingBefore = new Set(activity.filter((a) => a.pending > 0).map((a) => a.project));
  const fresh = next.filter((a) => a.pending > 0 && !waitingBefore.has(a.project));
  activity = next;
  refreshTray();
  if (fresh.length && !(win && win.isVisible() && win.isFocused()) && Notification.isSupported()) {
    const n = new Notification({ title: "Claude needs you", body: "Motion Studio Pro X has a question waiting.", icon: path.join(ICONS, "app.png") });
    n.on("click", show);
    n.show();
  }
}

// `electron . --quit` asks the running app to quit, for installers and scripts.
const wantsQuit = (argv) => argv.includes("--quit");

if (!app.requestSingleInstanceLock()) app.quit();
else if (wantsQuit(process.argv)) app.quit();
else {
  app.setAppUserModelId("com.motionstudio.prox");
  app.on("second-instance", (_e, argv) => (wantsQuit(argv) ? quit() : show()));
  app.on("window-all-closed", () => {});          // the tray keeps the app alive
  app.on("before-quit", () => { quitting = true; stopServer(); });
  app.whenReady().then(async () => {
    startMenuShortcut();
    tray = new Tray(nativeImage.createFromPath(path.join(ICONS, "tray.png")));
    tray.on("click", show);
    refreshTray();
    await startServer();
    createWindow();
    setInterval(poll, 3000);
  });
}
