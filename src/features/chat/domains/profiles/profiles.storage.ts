/**
 * Profile storage — ported from
 * `superhero-app/src/features/chat/domains/profiles/profiles.storage.ts`.
 *
 * Over the session's encrypted KV store. Cached kind-0 profiles carry names /
 * `ae_address` / bio, so they are sealed at rest with the rest of the chat data.
 */
import type { Profile, StoredProfiles } from '../../core/types';
import { StorageKeys } from '../../core/constants';
import { getChatStore, inTurn, readRecord } from '../../storage/chat-store';

export async function saveProfiles(profiles: StoredProfiles): Promise<void> {
  await getChatStore().setItem(StorageKeys.PROFILES, JSON.stringify(profiles));
}

const readProfiles = () => readRecord<StoredProfiles>(StorageKeys.PROFILES, {});

export function loadProfiles(): Promise<StoredProfiles> {
  return readProfiles().catch(() => ({}));
}

export function saveProfile(pubkey: string, profile: Profile): Promise<void> {
  return inTurn(async () => {
    const profiles = await readProfiles();
    profiles[pubkey] = profile;
    await saveProfiles(profiles);
  });
}

/** Read one cached profile, or null. Rejects when the read fails: callers publish it edited. */
export async function getProfile(pubkey: string): Promise<Profile | null> {
  const profiles = await readProfiles();
  return profiles[pubkey] || null;
}
