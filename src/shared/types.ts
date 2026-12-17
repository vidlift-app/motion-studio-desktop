// What the main process and the pages (the wizard, the start-up page) say to each other through preload.ts.

export interface ShellState {
  /** The install folder the wizard set up: <install>/studio, styles, runtime, state, user. */
  installDir: string | null;
  /** The wizard finished and the studio was set up at least once. */
  setupDone: boolean;
  githubLogin: string | null;
  channel: "stable" | "beta";
  windowBounds: { x: number; y: number; width: number; height: number; maximized: boolean } | null;
  /** The studio window's zoom (Ctrl/Cmd + = - 0), 1 = 100%. */
  zoom?: number;
}

export interface ShellInfo {
  platform: "win32" | "darwin" | "linux";
  arch: string;
  version: string;
  defaultInstallDir: string;
  state: ShellState;
  /** MSPX_TEST_RELEASES: releases come from a local folder and GitHub and the licence server are skipped. */
  testMode: boolean;
  communityUrl: string;
}

export interface DeviceCode {
  device_code: string;
  user_code: string;
  verification_uri: string;
  interval: number;
  expires_in: number;
}

export type DevicePoll =
  | { status: "pending" | "slow_down" }
  | { status: "ok"; login: string }
  | { status: "expired" | "denied" | "error"; message: string };

/** The GitHub step's result: signed in, then the licence and access to the releases checked. */
export interface AccessCheck {
  login: string;
  licence: LicenseResult | null;
  releases: { ok: true; version: string; name: string } | { ok: false; message: string };
}

export type LicenseResult =
  | { ok: true; status: "active" | "ended"; name?: string; updatesUntil?: string | null }
  | { ok: false; error: string; message: string; canContinue: boolean };

export interface FolderCheck {
  path: string;
  ok: boolean;
  freeGb: number | null;
  message: string | null;
}

export interface ClaudeStatus {
  found: boolean;
  path: string | null;
  version: string | null;
  loggedIn: boolean | null;
  plan: string | null;
  /** What the install or sign-in printed last, for the page while it runs. */
  busy: "installing" | "signing-in" | null;
  log: string[];
  error: string | null;
}

export interface InstallPlan {
  installDir: string;
  channel: "stable" | "beta";
  licenseKey: string | null;
  /** the plugins the member ticked (ids); the studio installs them at its first start */
  plugins?: string[];
}

export interface PluginChoice {
  id: string;
  name: string;
  line: string;
  recommended: boolean;
}

export interface StepRow {
  id: string;
  label: string;
  state: "waiting" | "running" | "done" | "skipped" | "failed";
  text: string;
  pct: number | null;
}

export interface InstallProgress {
  steps: StepRow[];
  log: string[];
  error: string | null;
  finished: boolean;
}

/** The start-up page: starting, an update installing, or stopped with the reason. */
export interface ShellStatus {
  mode: "starting" | "updating" | "error";
  message: string;
  log: string[];
}

export interface MotionStudioApi {
  info(): Promise<ShellInfo>;
  githubStart(): Promise<DeviceCode>;
  githubPoll(deviceCode: string): Promise<DevicePoll>;
  checkAccess(licenseKey: string | null): Promise<AccessCheck>;
  normalizeKey(raw: string): Promise<string | null>;
  chooseFolder(start?: string): Promise<string | null>;
  checkFolder(path: string): Promise<FolderCheck>;
  claudeStatus(): Promise<ClaudeStatus>;
  claudeInstall(): Promise<ClaudeStatus>;
  claudeSignIn(): Promise<ClaudeStatus>;
  onClaude(cb: (s: ClaudeStatus) => void): () => void;
  install(plan: InstallPlan): Promise<void>;
  plugins(channel: "stable" | "beta"): Promise<PluginChoice[]>;
  onProgress(cb: (p: InstallProgress) => void): () => void;
  finish(opts: { openAtLogin: boolean }): Promise<void>;
  onShellStatus(cb: (s: ShellStatus) => void): () => void;
  shellStatus(): Promise<ShellStatus>;
  retryStart(): Promise<void>;
  openLogs(): Promise<void>;
  openExternal(url: string): Promise<void>;
  copy(text: string): Promise<void>;
  quit(): Promise<void>;
}
