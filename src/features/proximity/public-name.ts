/** Longest public name shown, in code points; the rest is cut. */
export const MAX_PUBLIC_NAME = 64;

/**
 * Control and format characters, e.g. bidi overrides (U+202A–202E) and isolates
 * (U+2066–2069) that can make a name read as something else, or zero-width
 * spaces. The joiners (U+200C, U+200D) stay: scripts such as Persian and emoji
 * sequences need them, and so do the tag characters of subdivision flags.
 */
const HIDDEN = /[\p{Cc}\p{Cf}]/gu;
const KEPT = /^(?:\u200C|\u200D|[\u{E0020}-\u{E007F}])$/u;

/** An encoded æternity id, e.g. someone else's `ak_…` address posing as a name. */
const ID_LIKE = /^[a-z]{2}_[1-9A-HJ-NP-Za-km-z]{30,}$/;

/**
 * A public name as people may see it, or null when there is none worth showing.
 * The API gives an account without a name its address as the name, and an address
 * is no name either, whosever it is.
 */
export function cleanPublicName(name: string | null, address: string): string | null {
  if (name === null) return null;
  const text = name.replace(HIDDEN, (char) => (KEPT.test(char) ? char : '')).trim();
  if (!text || text === address || ID_LIKE.test(text)) return null;
  const chars = Array.from(text);
  return chars.length > MAX_PUBLIC_NAME
    ? chars.slice(0, MAX_PUBLIC_NAME).join('').trimEnd()
    : text;
}
