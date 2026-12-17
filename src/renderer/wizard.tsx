// The install wizard: Welcome -> Licence key -> GitHub -> Where to install -> Claude Code -> Plugins -> Install -> Done.
// Plain words for members; every step that can wait says so and can be skipped.
import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import type { AccessCheck, ClaudeStatus, DeviceCode, FolderCheck, InstallProgress, PluginChoice, ShellInfo } from "../shared/types";
import mark from "./mark.png";
import "./styles.css";
import './scrollbars';

const api = window.mspx;
const STEPS = [
  ["welcome", "Welcome"],
  ["key", "Licence key"],
  ["github", "GitHub"],
  ["where", "Where to install"],
  ["claude", "Claude Code"],
  ["plugins", "Plugins"],
  ["install", "Install"],
  ["done", "Done"],
] as const;
type StepId = (typeof STEPS)[number][0];

interface Plan {
  key: string | null;
  installDir: string;
  channel: "stable" | "beta";
  plugins: string[] | null;
}

function Toggle({ on, onChange, label, hint }: { on: boolean; onChange: (v: boolean) => void; label: string; hint?: string }) {
  return (
    <label className={`toggle ${on ? "on" : ""}`}>
      <div><b>{label}</b>{hint && <small className="hint">{hint}</small>}</div>
      <input type="checkbox" checked={on} onChange={(e) => onChange(e.target.checked)} />
      <span className="sw" />
    </label>
  );
}

function Shell({ step, info, children }: { step: StepId; info: ShellInfo | null; children: React.ReactNode }) {
  const at = STEPS.findIndex(([id]) => id === step);
  return (
    <>
      <div className="drag"><img className="mark" src={mark} alt="" />Set up Motion Studio Pro X{info?.testMode && <span className="chip">Test mode</span>}</div>
      <div className="wiz">
        <nav className="rail" aria-label="Setup steps">
          {STEPS.map(([id, name], i) => (
            <div key={id} className={`step ${i === at ? "on" : i < at ? "done" : ""}`} aria-current={i === at ? "step" : undefined}>
              <i>{i < at ? "✓" : i + 1}</i>{name}
            </div>
          ))}
          <div className="grow" />
          <small>Version {info?.version ?? ""}</small>
        </nav>
        <main className="pane">{children}</main>
      </div>
    </>
  );
}

function Welcome({ next }: { next: () => void }) {
  return (
    <>
      <h1>Welcome to Motion Studio Pro X</h1>
      <p className="lede">Let's set up your studio. It takes about 10 minutes and needs the internet. Everything it installs stays in one folder you choose.</p>
      <div className="body">
        <div className="card">
          <b>You'll need</b>
          <div className="need"><span>🔑</span><p><b>Your licence key</b><small>It's in your welcome email from YTA Insiders. The same key works for VidLift.</small></p></div>
          <div className="need"><span>🐙</span><p><b>Your GitHub account</b><small>The one you connected when you joined. New versions download through it.</small></p></div>
          <div className="need"><span>✳️</span><p><b>A Claude plan (Pro or Max)</b><small>Claude makes your videos, on your own Claude account. We'll install Claude Code for you if it isn't here yet.</small></p></div>
          <div className="need"><span>💾</span><p><b>About 6 GB of free space</b><small>Plus room for your videos.</small></p></div>
        </div>
      </div>
      <div className="foot"><div className="grow" /><button className="btn primary" onClick={next} autoFocus>Start</button></div>
    </>
  );
}

function Key({ plan, setPlan, next, back }: { plan: Plan; setPlan: (p: Plan) => void; next: () => void; back: () => void }) {
  const [raw, setRaw] = useState(plan.key ?? "");
  const [err, setErr] = useState<string | null>(null);
  const go = async () => {
    const k = await api.normalizeKey(raw);
    if (!k) return setErr("That isn't a licence key. It looks like VL-ABCD-EFGH-JKLM-NPQR.");
    setPlan({ ...plan, key: k });
    next();
  };
  return (
    <>
      <h1>Your licence key</h1>
      <p className="lede">Paste the key from your welcome email. It keeps new templates, features and fixes coming to you while you're a member.</p>
      <div className="body">
        <input className="text key" value={raw} onChange={(e) => { setRaw(e.target.value); setErr(null); }} placeholder="VL-XXXX-XXXX-XXXX-XXXX"
               spellCheck={false} autoComplete="off" autoFocus aria-label="Licence key" onKeyDown={(e) => e.key === "Enter" && raw.trim() && go()} />
        {err && <span className="err">{err}</span>}
        <p className="hint">Can't find it? Search your email for "YTA Insiders", or ask in the community. You can also add it later in Settings › Licence; the studio works without it for 14 days.</p>
      </div>
      <div className="foot">
        <button className="btn ghost" onClick={back}>Back</button>
        <div className="grow" />
        <button className="btn ghost" onClick={() => { setPlan({ ...plan, key: null }); next(); }}>Add it later</button>
        <button className="btn primary" onClick={go} disabled={!raw.trim()}>Continue</button>
      </div>
    </>
  );
}

function GitHub({ plan, info, next, back, toKey }: { plan: Plan; info: ShellInfo | null; next: () => void; back: () => void; toKey: () => void }) {
  const [code, setCode] = useState<DeviceCode | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [login, setLogin] = useState<string | null>(null);
  const [check, setCheck] = useState<AccessCheck | null>(null);
  const [checking, setChecking] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  const verify = async () => {
    setChecking(true);
    try { setCheck(await api.checkAccess(plan.key)); } catch (e) { setErr(e instanceof Error ? e.message : String(e)); }
    setChecking(false);
  };
  const start = async () => {
    setErr(null);
    try {
      const d = await api.githubStart();
      setCode(d);
      if (!info?.testMode) void api.openExternal(d.verification_uri);
      let wait = (d.interval || 5) * 1000;
      const poll = async () => {
        try {
          const r = await api.githubPoll(d.device_code);
          if (r.status === "ok") { setCode(null); setLogin(r.login); return void verify(); }
          if (r.status === "slow_down") wait += 5000;
          else if (r.status !== "pending") { setCode(null); return setErr("message" in r ? r.message : "GitHub refused the sign-in."); }
        } catch { /* a dropped poll: try again */ }
        timer.current = setTimeout(poll, wait);
      };
      timer.current = setTimeout(poll, wait);
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)); }
  };

  const lic = check?.licence;
  const canGo = !!check && check.releases.ok && (!lic || lic.ok || lic.canContinue);
  return (
    <>
      <h1>Sign in with GitHub</h1>
      <p className="lede">Motion Studio Pro X downloads through your GitHub account. Use the one you connected when you joined YTA Insiders.</p>
      <div className="body">
        {!login && !code && <div className="row"><button className="btn primary" onClick={start} autoFocus>Sign in with GitHub</button></div>}
        {code && (
          <div className="card">
            <b>Enter this code on GitHub</b>
            <small>A GitHub page opened in your browser. Type or paste this code there, then click <b>Authorize</b>.</small>
            <div className="row">
              <span className="code">{code.user_code}</span>
              <button className="btn small" onClick={() => api.copy(code.user_code)}>Copy</button>
              <button className="btn small ghost" onClick={() => api.openExternal(code.verification_uri)}>Open GitHub again</button>
            </div>
            <div className="row"><span className="spin" /><small>Waiting for GitHub…</small></div>
          </div>
        )}
        {login && <div className="card ok"><b>Signed in as {login}</b></div>}
        {checking && <div className="row"><span className="spin" /><small className="hint">Checking your licence and access…</small></div>}
        {lic && (
          <div className={`card ${lic.ok ? (lic.status === "ended" ? "wait" : "ok") : lic.canContinue ? "wait" : "bad"}`}>
            <b>{lic.ok ? (lic.status === "ended" ? "Your membership has ended" : "Your licence is active") : lic.canContinue ? "The licence will be checked later" : "The licence key was not accepted"}</b>
            <small>{lic.ok ? (lic.status === "ended" ? "You can install and use the studio, but updates are paused until you rejoin." : lic.name ? `Welcome, ${lic.name}.` : "Updates will reach you as they come out.") : lic.message}</small>
            {!lic.ok && !lic.canContinue && <div className="row"><button className="btn small" onClick={toKey}>Change the key</button></div>}
          </div>
        )}
        {check && !check.releases.ok && (
          <div className="card bad"><b>This account can't download Motion Studio Pro X yet</b><small>{check.releases.message}</small>
            <div className="row"><button className="btn small" onClick={verify}>Check again</button><button className="btn small ghost" onClick={() => { setLogin(null); setCheck(null); }}>Use another account</button></div>
          </div>
        )}
        {check?.releases.ok && <span className="okline">Ready to download Motion Studio Pro X {check.releases.name}.</span>}
        {err && <span className="err">{err}</span>}
      </div>
      <div className="foot">
        <button className="btn ghost" onClick={back}>Back</button>
        <div className="grow" />
        {lic && !lic.ok && !lic.canContinue && check?.releases.ok && <button className="btn ghost" onClick={next}>Continue without the key</button>}
        <button className="btn primary" onClick={next} disabled={!canGo || (!!lic && !lic.ok && !lic.canContinue)}>Continue</button>
      </div>
    </>
  );
}

function Where({ plan, setPlan, next, back }: { plan: Plan; setPlan: (p: Plan) => void; next: () => void; back: () => void }) {
  const [check, setCheck] = useState<FolderCheck | null>(null);
  useEffect(() => { void api.checkFolder(plan.installDir).then(setCheck); }, [plan.installDir]);
  const pick = async () => {
    const got = await api.chooseFolder(plan.installDir);
    if (got) setPlan({ ...plan, installDir: /motionstudioprox$/i.test(got) ? got : `${got}${got.endsWith("\\") || got.endsWith("/") ? "" : (got.includes("\\") ? "\\" : "/")}MotionStudioProX` });
  };
  return (
    <>
      <h1>Where to install</h1>
      <p className="lede">The studio, its tools and your videos live in this folder. Pick a drive with plenty of space. Not inside OneDrive or Dropbox.</p>
      <div className="body">
        <div className="row"><input className="text" value={plan.installDir} onChange={(e) => setPlan({ ...plan, installDir: e.target.value })} spellCheck={false} aria-label="Install folder" style={{ flex: 1 }} />
          <button className="btn" onClick={pick}>Change…</button></div>
        {check && (check.ok
          ? <span className={check.message ? "hint" : "okline"}>{check.freeGb !== null ? `${check.freeGb} GB free on this drive. ` : ""}{check.message ?? "Good to go."}</span>
          : <span className="err">{check.message}</span>)}
      </div>
      <div className="foot"><button className="btn ghost" onClick={back}>Back</button><div className="grow" /><button className="btn primary" onClick={next} disabled={!check?.ok}>Continue</button></div>
    </>
  );
}

function Claude({ next, back }: { next: () => void; back: () => void }) {
  const [s, setS] = useState<ClaudeStatus | null>(null);
  useEffect(() => { void api.claudeStatus().then(setS); return api.onClaude(setS); }, []);
  const ready = !!s?.found && s.loggedIn === true;
  return (
    <>
      <h1>Claude Code</h1>
      <p className="lede">Claude does the work: it writes, designs and renders each video in Claude Code, on your own Claude plan (Pro or Max). The studio shows you what it's doing and passes your notes to it.</p>
      <div className="body">
        {!s && <div className="row"><span className="spin" /><small className="hint">Looking for Claude Code…</small></div>}
        {s && (
          <div className={`card ${ready ? "ok" : s.found ? "wait" : ""}`}>
            <b>{ready ? "Claude Code is ready" : s.found ? (s.loggedIn === false ? "Claude Code is installed, not signed in yet" : "Claude Code is installed") : "Claude Code isn't on this computer yet"}</b>
            <small>{ready ? [s.plan && `${s.plan[0].toUpperCase()}${s.plan.slice(1)} plan`, s.version && `version ${s.version}`].filter(Boolean).join(" · ") || "Signed in."
              : s.found ? "Sign in with your Claude account. Your browser opens; come back here when it says you're signed in."
              : "Install it with Anthropic's official installer. It takes a minute."}</small>
            <div className="row">
              {!s.found && <button className="btn primary" onClick={() => api.claudeInstall().then(setS)} disabled={!!s.busy}>{s.busy === "installing" ? "Installing…" : "Install Claude Code"}</button>}
              {s.found && !ready && <button className="btn primary" onClick={() => api.claudeSignIn().then(setS)} disabled={!!s.busy}>{s.busy === "signing-in" ? "Waiting for the browser…" : "Sign in to Claude"}</button>}
              <button className="btn ghost small" onClick={() => api.claudeStatus().then(setS)} disabled={!!s.busy}>Check again</button>
            </div>
            {s.busy && <div className="row"><span className="spin" /><small>{s.busy === "installing" ? "Installing Claude Code…" : "Finish the sign-in in your browser."}</small></div>}
            {s.log.length > 0 && s.busy && <pre className="log">{s.log.join("\n")}</pre>}
            {s.error && <span className="err">{s.error}</span>}
          </div>
        )}
        <p className="hint">No Claude plan yet? You can get one at claude.ai, then sign in here or later in the studio's Settings › Claude.</p>
      </div>
      <div className="foot">
        <button className="btn ghost" onClick={back}>Back</button><div className="grow" />
        {!ready && <button className="btn ghost" onClick={next}>Do this later</button>}
        <button className="btn primary" onClick={next} disabled={!ready}>Continue</button>
      </div>
    </>
  );
}

function Plugins({ plan, setPlan, next, back }: { plan: Plan; setPlan: (p: Plan) => void; next: () => void; back: () => void }) {
  const [list, setList] = useState<PluginChoice[] | null>(null);
  useEffect(() => {
    void api.plugins(plan.channel).then((l) => {
      setList(l);
      if (!plan.plugins) setPlan({ ...plan, plugins: l.filter((p) => p.recommended).map((p) => p.id) });
    });
  }, []);   // eslint-disable-line react-hooks/exhaustive-deps
  const on = (id: string) => (plan.plugins ?? []).includes(id);
  const flip = (id: string) => setPlan({ ...plan, plugins: on(id) ? (plan.plugins ?? []).filter((x) => x !== id) : [...(plan.plugins ?? []), id] });
  return (
    <>
      <h1>Plugins</h1>
      <p className="lede">Plugins are the tools Claude uses to make your videos: voices, music, sound effects, images and more. The ticked ones suit most members. You can add or remove any of them later in Settings › Plugins.</p>
      <div className="body">
        {!list && <div className="row"><span className="spin" /><small className="hint">Getting the list…</small></div>}
        {list?.map((p) => <Toggle key={p.id} on={on(p.id)} onChange={() => flip(p.id)} label={p.name} hint={p.line} />)}
      </div>
      <div className="foot"><button className="btn ghost" onClick={back}>Back</button><div className="grow" /><button className="btn primary" onClick={next} disabled={!list}>Continue</button></div>
    </>
  );
}

function Install({ plan, next }: { plan: Plan; next: () => void }) {
  const [p, setP] = useState<InstallProgress | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [showLog, setShowLog] = useState(false);
  const started = useRef(false);
  const run = () => {
    setErr(null);
    api.install({ installDir: plan.installDir, channel: plan.channel, licenseKey: plan.key, plugins: plan.plugins ?? undefined }).catch((e) => setErr(e instanceof Error ? e.message : String(e)));
  };
  useEffect(() => {
    const off = api.onProgress(setP);
    if (!started.current) { started.current = true; run(); }
    return off;
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (p?.finished) next(); }, [p?.finished]); // eslint-disable-line react-hooks/exhaustive-deps
  const failed = err || p?.error;
  return (
    <>
      <h1>Installing</h1>
      <p className="lede">This takes about 10 minutes the first time. You can leave this window open and do something else.</p>
      <div className="body">
        <div className="steps">
          {(p?.steps ?? []).map((s) => (
            <div key={s.id} className={`srow ${s.state}`}>
              {s.state === "running" ? <span className="spin" style={{ justifySelf: "center" }} /> : <span className="dot" />}
              <b>{s.label}</b>
              {s.text && <small title={s.text}>{s.text}</small>}
              {s.state === "running" && s.pct !== null && <div className="bar"><i style={{ width: `${s.pct}%` }} /></div>}
            </div>
          ))}
        </div>
        {failed && <div className="card bad"><b>The install stopped</b><small>{failed}</small><div className="row"><button className="btn small primary" onClick={run}>Try again</button></div></div>}
        <div className="row"><button className="btn small ghost" onClick={() => setShowLog(!showLog)}>{showLog ? "Hide the details" : "Show the details"}</button></div>
        {showLog && <pre className="log">{(p?.log ?? []).slice(-80).join("\n") || "Nothing yet."}</pre>}
      </div>
    </>
  );
}

function Done({ info }: { info: ShellInfo | null }) {
  const [atLogin, setAtLogin] = useState(false);
  const [busy, setBusy] = useState(false);
  return (
    <>
      <h1>Your studio is ready</h1>
      <p className="lede">Pick a template on the home page, describe your video, and Claude starts on it. The tour shows you around the first time.</p>
      <div className="body">
        <Toggle on={atLogin} onChange={setAtLogin} label="Open when my computer starts" hint="It starts in the tray, so Claude can carry on with your videos." />
        <div className="card"><b>Help is in the app</b><small>Settings › Guide explains every part of the studio. Updates arrive by themselves; Settings › Updates shows what's new.</small>
          {info?.communityUrl && <div className="row"><button className="btn small ghost" onClick={() => api.openExternal(info.communityUrl)}>Open the community</button></div>}</div>
      </div>
      <div className="foot"><div className="grow" />
        <button className="btn primary" disabled={busy} autoFocus onClick={async () => { setBusy(true); await api.finish({ openAtLogin: atLogin }); }}>{busy ? "Opening…" : "Open Motion Studio Pro X"}</button>
      </div>
    </>
  );
}

function Wizard() {
  const [info, setInfo] = useState<ShellInfo | null>(null);
  const [step, setStep] = useState<StepId>("welcome");
  const [plan, setPlan] = useState<Plan>({ key: null, installDir: "", channel: "stable", plugins: null });
  useEffect(() => {
    void api.info().then((i) => {
      setInfo(i);
      setPlan((p) => ({ ...p, installDir: i.state.installDir || i.defaultInstallDir, channel: i.state.channel }));
    });
  }, []);
  const go = (id: StepId) => setStep(id);
  const at = STEPS.findIndex(([id]) => id === step);
  const next = () => go(STEPS[Math.min(STEPS.length - 1, at + 1)][0]);
  const back = () => go(STEPS[Math.max(0, at - 1)][0]);
  return (
    <Shell step={step} info={info}>
      {step === "welcome" && <Welcome next={next} />}
      {step === "key" && <Key plan={plan} setPlan={setPlan} next={next} back={back} />}
      {step === "github" && <GitHub plan={plan} info={info} next={next} back={back} toKey={() => go("key")} />}
      {step === "where" && <Where plan={plan} setPlan={setPlan} next={next} back={back} />}
      {step === "claude" && <Claude next={next} back={back} />}
      {step === "plugins" && <Plugins plan={plan} setPlan={setPlan} next={next} back={back} />}
      {step === "install" && <Install plan={plan} next={next} />}
      {step === "done" && <Done info={info} />}
    </Shell>
  );
}

createRoot(document.getElementById("root")!).render(<Wizard />);
