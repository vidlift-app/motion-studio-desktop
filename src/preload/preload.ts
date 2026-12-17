/// <reference lib="dom" />
// window.mspx: the wizard's and the start-up page's way to the main process (src/shared/types.ts MotionStudioApi).
// The pages run sandboxed with context isolation, so this file may only require "electron".

import { contextBridge, ipcRenderer, type IpcRendererEvent } from "electron";
import type { ClaudeStatus, InstallProgress, MotionStudioApi, ShellStatus } from "../shared/types";

/** A failed call rejects with the main process's own message, without Electron's prefix. */
const call = (method: string, ...args: unknown[]): Promise<any> =>
  ipcRenderer.invoke(`mspx:${method}`, ...args).catch((e: unknown) => {
    const msg = e instanceof Error ? e.message : String(e);
    throw new Error(msg.replace(/^Error invoking remote method '[^']*': (?:\w*Error: )?/, ""));
  });

/** The newest message on a channel, kept from page load on, so a page that subscribes late still gets it. */
function channel<T>(name: string): (cb: (value: T) => void) => () => void {
  let last: T | undefined;
  const listeners = new Set<(value: T) => void>();
  ipcRenderer.on(name, (_e: IpcRendererEvent, value: T) => {
    last = value;
    for (const cb of listeners) cb(value);
  });
  return (cb) => {
    listeners.add(cb);
    if (last !== undefined) cb(last);
    return () => {
      listeners.delete(cb);
    };
  };
}

const api: MotionStudioApi = {
  info: () => call("info"),
  githubStart: () => call("githubStart"),
  githubPoll: (deviceCode) => call("githubPoll", deviceCode),
  checkAccess: (key) => call("checkAccess", key),
  normalizeKey: (raw) => call("normalizeKey", raw),
  chooseFolder: (start) => call("chooseFolder", start),
  checkFolder: (p) => call("checkFolder", p),
  claudeStatus: () => call("claudeStatus"),
  claudeInstall: () => call("claudeInstall"),
  claudeSignIn: () => call("claudeSignIn"),
  onClaude: channel<ClaudeStatus>("claude"),
  install: (plan) => call("install", plan),
  plugins: (channel) => call("plugins", channel),
  onProgress: channel<InstallProgress>("progress"),
  finish: (opts) => call("finish", opts),
  onShellStatus: channel<ShellStatus>("shell-status"),
  shellStatus: () => call("shellStatus"),
  retryStart: () => call("retryStart"),
  openLogs: () => call("openLogs"),
  openExternal: (url) => call("openExternal", url),
  copy: (text) => call("copy", text),
  quit: () => call("quit"),
};

contextBridge.exposeInMainWorld("mspx", api);
