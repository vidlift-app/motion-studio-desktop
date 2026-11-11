// Where Motion Studio Pro X's releases, sign-in and licence live. The values come from the studio's own
// studio/release.json at build time (generated.ts); the licence is VidLift's, so one key works for both apps.

export * from "./generated";
import { LICENSE_PUBLIC_KEY_DEFAULT, LICENSE_SERVER_DEFAULT } from "./generated";

export const GITHUB_API = "https://api.github.com";
export const USER_AGENT = "MotionStudioProX-Desktop";

/** A development run (`electron .` from a checkout, or Node for the tests), never the shipped app: only there may the
 * environment point the licence check at another server or key. */
export const DEV_RUN = !process.versions.electron || !!(process as { defaultApp?: boolean }).defaultApp;
const devEnv = (name: string): string | undefined => (DEV_RUN ? process.env[name] : undefined);

export const LICENSE_SERVER = devEnv("MSPX_LICENSE_SERVER") || LICENSE_SERVER_DEFAULT;
export const LICENSE_PUBLIC_KEY = devEnv("MSPX_LICENSE_PUBLIC_KEY") || LICENSE_PUBLIC_KEY_DEFAULT;

/** MSPX_TEST_RELEASES=<folder>: the catalog, its signature and the zip come from a local folder (release/release.py
 * local makes one), and the GitHub and licence steps are skipped, as studio/updates.py does. Everything is still
 * checked against the release key built into the app, so a folder nobody signed is refused. */
export const TEST_RELEASES = process.env.MSPX_TEST_RELEASES || null;

/** The studio's own ports: clear of VidLift's (4600, 5173, 8000, 8765, 8791, 8799). */
export const FIRST_PORT = 18810;
export const LAST_PORT = 18829;

/** What boot.py exits with to be started again (an update was staged); it handles that itself. */
export const RESTART_CODE = 75;
