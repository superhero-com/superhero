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

/** Relays answer in any order, and one that missed an update still sends the old profile. */
export function withProfile(
  profiles: StoredProfiles,
  pubkey: string,
  profile: Profile,
): StoredProfiles {
  if ((profiles[pubkey]?.createdAt ?? 0) > (profile.createdAt ?? 0)) return profiles;
  return { ...profiles, [pubkey]: profile };
}

export function saveProfile(pubkey: string, profile: Profile): Promise<void> {
  return inTurn(async () => {
    await saveProfiles(withProfile(await readProfiles(), pubkey, profile));
  });
}

/** Read one cached profile, or null. Rejects when the read fails: callers publish it edited. */
export async function getProfile(pubkey: string): Promise<Profile | null> {
  const profiles = await readProfiles();
  return profiles[pubkey] || null;
}
