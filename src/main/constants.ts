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

/** The studio's own plugins, for the wizard's Plugins step when the release list can't be read yet (it lists the
 *  catalog's plugins when it can). Ticked = recommended. The studio installs the member's choice on its first start. */
export const DEFAULT_PLUGINS: { id: string; name: string; line: string; recommended: boolean }[] = [
  { id: "ai33-voice", name: "AI voices", line: "Narration in hundreds of natural voices, or your own cloned voice.", recommended: true },
  { id: "ai33-sfx", name: "AI sound effects", line: "Any sound effect from a short description.", recommended: true },
  { id: "ai33-music", name: "AI music", line: "Original soundtracks made to fit each video.", recommended: true },
  { id: "images", name: "Image search", line: "Find and download images, with filters and licences.", recommended: true },
  { id: "x-twitter", name: "Twitter (X)", line: "Posts, replies and searches from X, and clean post cards.", recommended: false },
  { id: "background-remover", name: "Background remover", line: "Remove a photo's background (needs a Kie.ai key).", recommended: false },
  { id: "voice-enhance", name: "Voice enhancer", line: "Clean up a real voice recording, on this computer.", recommended: false },
  { id: "gemini", name: "Google Gemini", line: "Generated music with Lyria (needs a Gemini key).", recommended: false },
  { id: "elevenlabs", name: "ElevenLabs", line: "Sound effects and voices on your own ElevenLabs plan.", recommended: false },
  { id: "heygen", name: "HeyGen", line: "Talking avatar videos: a presenter who reads your script.", recommended: false },
];
