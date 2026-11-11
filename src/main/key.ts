// The member's licence key, VL-XXXX-XXXX-XXXX-XXXX: 16 characters with no 0/O/1/I (studio/license.py normalize_key).

export const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

/** The dashed, upper-case key from what the member typed (spaces, lower case and a missing VL- are fine), or null. */
export function normalizeKey(raw: string): string | null {
  let s = String(raw ?? "").toUpperCase().replace(/[\s-]/g, "");
  if (s.length === 18 && s.startsWith("VL")) s = s.slice(2);
  if (s.length !== 16 || [...s].some((c) => !ALPHABET.includes(c))) return null;
  return `VL-${s.slice(0, 4)}-${s.slice(4, 8)}-${s.slice(8, 12)}-${s.slice(12)}`;
}
