import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, hexToBytes, utf8ToBytes } from '@noble/hashes/utils.js';
import { npubEncode, nsecEncode } from 'nostr-tools/nip19';
import { getPublicKey } from 'nostr-tools/pure';

import { createDerivedNostrIdentity } from '@/features/chat/identity/derived-identity';

import type { Area } from '../levels';
import type { NearbyIdentity } from '../wrap';

/** The same identity the chat session hands out, built from a raw key for tests. */
export function identityOf(secHex: string): NearbyIdentity {
  const sec = hexToBytes(secHex);
  const publicKey = getPublicKey(sec);
  return createDerivedNostrIdentity({
    privateKey: secHex,
    publicKey,
    npub: npubEncode(publicKey),
    nsec: nsecEncode(sec),
  });
}

// Same labels as the mobile fixtures, so these are the vectors' keys.
function keyFor(label: string) {
  const secHex = bytesToHex(sha256(utf8ToBytes(`superhero nearby v1 ${label}`)));
  return { secHex, pub: getPublicKey(hexToBytes(secHex)), identity: identityOf(secHex) };
}

export const alice = keyFor('alice');
export const bob = keyFor('bob');
export const carol = keyFor('carol');
export const mallory = keyFor('mallory');

/** Valid addresses, the ones the vectors use. */
export const FRIENDS = [
  'ak_ncZy2EMCzMdjNhK356SN2FuTpLBLzNkQsb7bSkrWvCCSZWZkc',
  'ak_2mHvzNbBgUdpNjgBmnbLA2x9zqjnB5UG8LP7ndqeK8UbdocbCc',
  'ak_TfEvvbZFyrNafR8tfBBKqwJ8bsfomFpfMSpinFtKVDCrSQsei',
  'ak_Hj2uGpeEoMYka7ixUxLBf4kKHSZVuk5bmdreM17p8X5oSUyxU',
  'ak_2XRF8CUPxgtcEZujRtHC74vL5Wk9Fdra3rE3ETQziB3r6R6GNU',
  'ak_2gnHyBN7yAjshgBNpSxZ4ff1iaNhnA5kUridyu1fL9dyPPSTFp',
] as const;

/** 2026-05-28T20:26:40Z */
export const NOW = 1_780_000_000;

export const BERLIN: Area = {
  level: 'neighborhood',
  country: 'DE',
  city: '47a84c',
  neighborhood: '47a84e1',
};
/** Next to BERLIN's neighborhood, but across the edge of its city cell. */
export const ACROSS_EDGE: Area = {
  level: 'neighborhood',
  country: 'DE',
  city: '47a854',
  neighborhood: '47a851f',
};
/** Same city cell as BERLIN, but a neighborhood not touching its own. */
export const BERLIN_FAR: Area = {
  level: 'neighborhood',
  country: 'DE',
  city: '47a84c',
  neighborhood: '47a84eb',
};
export const MUNICH: Area = {
  level: 'neighborhood',
  country: 'DE',
  city: '479e74',
  neighborhood: '479e759',
};
export const PARIS: Area = {
  level: 'neighborhood',
  country: 'FR',
  city: '47e66c',
  neighborhood: '47e66e1',
};

/** JSON copy: nostr-tools caches verification on the event object itself. */
export const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value));
