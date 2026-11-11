// Motion Studio Pro X's desktop app. Two ways to run:
//   - the owner's dev build (this file sits in a git checkout of the studio): dev.cjs, the window over studio/server.py
//     started with the computer's own Python, exactly as before;
//   - a member's app (the installer, or MSPX_DESKTOP_MODE=install for a rehearsal): dist/main/main.js, the install
//     wizard on the first start, then studio/boot.py in the install folder.
const fs = require("node:fs");
const path = require("node:path");

const repo = path.resolve(__dirname, "..", "..");
const devBuild = process.env.MSPX_DESKTOP_MODE !== "install"
  && fs.existsSync(path.join(repo, ".git")) && fs.existsSync(path.join(repo, "studio", "server.py"));
require(devBuild ? "./dev.cjs" : "./dist/main/main.js");
