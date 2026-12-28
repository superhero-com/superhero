import { atom } from 'jotai';
import type { NostrLinkStatus } from './useNostrLinkCheck';

// Shared status atom: drives the link dialog of wallets on this device (NostrLinkGate). The room
// "enable posting" flow flips it to `'prompt'` to open that dialog and observes `'linked'`.
export const nostrLinkStatusAtom = atom<NostrLinkStatus>('idle');

type NostrLink = { address: string; npub: string | null };
const lastNostrLinkAtom = atom(null as NostrLink | null);
/** Every link found or made on this page, so the account menu shows a new one at once. */
export const nostrLinksAtom = atom<Record<string, string | null>>({});

/** What the last successful check found; `npub` is null for a wallet without a chat account. */
export const nostrLinkAtom = atom(
  (get) => get(lastNostrLinkAtom),
  (_get, set, link: NostrLink | null) => {
    set(lastNostrLinkAtom, link);
    if (link) set(nostrLinksAtom, (links) => ({ ...links, [link.address]: link.npub }));
  },
);

/** Raised to repeat a failed check. */
export const nostrLinkAttemptAtom = atom(0);

/** The chat setup dialog, for wallets whose seed is not on this device. Null while closed. */
export type ChatSetupStep = 'create' | 'import' | 'link';
export const chatSetupStepAtom = atom(null as ChatSetupStep | null);
/** The wallet to create a chat account for, while it is still becoming the active one. */
export const chatSetupForAtom = atom(null as string | null);
