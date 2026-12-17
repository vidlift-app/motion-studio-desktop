// The start-up page: shown while the studio starts or installs an update, and with the reason when it stopped.
import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import type { ShellStatus } from "../shared/types";
import mark from "./mark.png";
import "./styles.css";
import './scrollbars';

function Waiting() {
  const [s, setS] = useState<ShellStatus>({ mode: "starting", message: "Starting Motion Studio Pro X", log: [] });
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    void window.mspx.shellStatus().then(setS);   // after a reload: what the app said last
    return window.mspx.onShellStatus(setS);
  }, []);
  // the newest lines are the ones that say what went wrong
  const toEnd = (el: HTMLPreElement | null) => { if (el) requestAnimationFrame(() => { el.scrollTop = el.scrollHeight; }); };
  const retry = async () => {
    setBusy(true);
    try {
      await window.mspx.retryStart();
    } finally {
      setBusy(false);
    }
  };
  const title = s.mode === "error" ? "Motion Studio Pro X stopped" : s.mode === "updating" ? "Installing an update" : "Starting Motion Studio Pro X";
  return (
    <>
      <div className="drag"><img className="mark" src={mark} alt="" />Motion Studio Pro X</div>
      <div className="wait">
        <div className="wait-box">
          <img src={mark} alt="" />
          <h1>{title}</h1>
          {s.mode !== "error" ? (
            <div className="row" style={{ justifyContent: "center" }}><span className="spin" /><p>{s.message || "One moment"}</p></div>
          ) : (
            <>
              <p>{s.message} Your videos and settings are safe. Try starting it again; if it keeps stopping, send the lines below in the community.</p>
              {s.log.length > 0 && <pre className="log" ref={toEnd}>{s.log.join("\n")}</pre>}
              <div className="row" style={{ justifyContent: "center" }}>
                <button className="btn primary" onClick={retry} disabled={busy}>{busy ? "Starting…" : "Start again"}</button>
                <button className="btn" onClick={() => window.mspx.openLogs()}>Open the logs</button>
                <button className="btn ghost" onClick={() => window.mspx.copy(s.log.join("\n"))}>Copy</button>
                <button className="btn ghost" onClick={() => window.mspx.quit()}>Quit</button>
              </div>
            </>
          )}
          {s.mode === "updating" && <p className="hint">The studio comes back by itself in a moment. Your videos are never touched by an update.</p>}
        </div>
      </div>
    </>
  );
}

createRoot(document.getElementById("root")!).render(<Waiting />);
