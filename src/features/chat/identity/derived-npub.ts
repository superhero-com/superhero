/**
 * The public chat key each wallet on this device derives. Kept so the account menu can tell a
 * derived key from another linked one without asking the user to unlock. Public data only.
 */
const STORAGE_KEY = 'chat_derived_npubs';

function read(): Record<string, string> {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}');
    return value && typeof value === 'object' ? value as Record<string, string> : {};
  } catch {
    return {};
  }
}

export const derivedNpubFor = (address: string): string | null => {
  const npub = read()[address];
  return typeof npub === 'string' ? npub : null;
};

export function rememberDerivedNpub(address: string, npub: string): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...read(), [address]: npub }));
  } catch {
    // Without storage the menu shows the linked key without its source.
  }
}
