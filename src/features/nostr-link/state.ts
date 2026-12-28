import { atom } from 'jotai';
import type { NostrLinkStatus } from './useNostrLinkCheck';

// Shared status atom: drives the link dialog of wallets on this device (NostrLinkGate). The room
// "enable posting" flow flips it to `'prompt'` to open that dialog and observes `'linked'`.
export const nostrLinkStatusAtom = atom<NostrLinkStatus>('idle');

/** What the last successful check found; `npub` is null for a wallet without a chat account. */
export const nostrLinkAtom = atom(null as { address: string; npub: string | null } | null);

/** Raised to repeat a failed check. */
export const nostrLinkAttemptAtom = atom(0);

/** The chat setup dialog, for wallets whose seed is not on this device. Null while closed. */
export type ChatSetupStep = 'create' | 'import' | 'link';
export const chatSetupStepAtom = atom(null as ChatSetupStep | null);
