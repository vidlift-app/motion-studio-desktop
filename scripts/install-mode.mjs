// `npm run start:install`: the member's app from this checkout (the wizard, then boot.py), for a rehearsal.
import { spawn } from "node:child_process";
import electron from "electron";

const p = spawn(electron, ["."], { stdio: "inherit", env: { ...process.env, MSPX_DESKTOP_MODE: "install" } });
p.on("exit", (code) => process.exit(code ?? 0));
