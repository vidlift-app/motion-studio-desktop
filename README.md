# Motion Studio Pro X: the desktop app

Two ways it runs (`main.cjs` decides):

- **The owner's dev build** (this folder inside the git checkout): `dev.cjs`, the window and tray over
  `studio/server.py` on the computer's own Python. `Start Motion Studio.bat` starts it, as before.
- **A member's app** (the installer): `src/main/main.ts`. The first start is the install wizard (licence key, GitHub,
  where to install, Claude Code, install). After that it runs `studio/boot.py` in the install folder and shows the
  studio it serves. Quit stops Claude's sessions cleanly (`POST /api/desktop/quit`).

```bash
npm install
npm run build           # constants from ../release.json and ../runtime/runtime.json, then main + pages
npm test                # unit tests (after a build)
npm run start:install   # the member's app from this checkout (wizard, then boot.py)
npm run dist:win        # release/MotionStudioProX-Setup.exe   (dist:mac on a Mac: release/MotionStudioProX.dmg)
```

Rehearse a whole install with nothing published: `python release/release.py local <folder> <zip>` makes a signed
test catalog, then start the app with `MSPX_TEST_RELEASES=<folder>` (GitHub and the licence server are skipped; the
signature is still checked against the key built into the app).

`src/main/generated.ts` is written by `npm run constants` from `studio/release.json` and `studio/runtime/runtime.json`.
Commit it: the public installer repo (`vidlift-app/motion-studio-desktop`) builds from this folder alone, on a
`desktop-v*` tag (`.github/workflows/build.yml`).
