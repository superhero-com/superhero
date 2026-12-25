import { atom } from 'jotai';

export type TipStatus = { status: 'pending' | 'success' };

/** A failed tip has none: a notification says why it failed. */
export const tipStatusAtom = atom<Record<string, TipStatus>>({});

export function makeTipKey(toAddress: string, postId: string): string {
  const normalized = String(postId).endsWith('_v3') ? String(postId) : `${postId}_v3`;
  return `${toAddress}|${normalized}`;
}
