import {
  fireEvent, render, screen, waitFor,
} from '@testing-library/react';
import {
  afterEach, beforeEach, describe, expect, it, vi,
} from 'vitest';
import type { NostrEvent, Profile } from '../../core/types';
import { ProfileService } from '../../domains/profiles/profiles.service';
import type { NostrIdentityProvider } from '../../identity/nostr-identity';
import type { NostrClient } from '../../nostr/nostr-client';
import { clearChatStore, setChatStore } from '../../storage/chat-store';
import { createInMemoryKeyValueStore } from '../../storage/kv-store';
import { eventToProfile } from '../../utils/converters';
import { EditProfileDialog } from '../EditProfileDialog';

/**
 * What the dialog publishes, with the real service in between. Publishing replaces the whole
 * public profile, so whatever is left out of it is gone.
 */
const chat = { profile: null as Profile | null, profileService: null as ProfileService | null };
vi.mock('@/hooks', () => ({ useAccount: () => ({ activeAccount: 'ak_me' }) }));
vi.mock('../../hooks/useChat', () => ({ useChat: () => chat }));

const metadata = (createdAt: number, content: Record<string, string>) => ({
  id: `event-${createdAt}`, pubkey: 'me', kind: 0, tags: [], sig: '', created_at: createdAt, content: JSON.stringify(content),
}) as NostrEvent;
const PUBLISHED = {
  name: 'Alice', about: 'About me', picture: 'https://example.com/me.png', website: 'example.com', lud16: 'new@wallet.example', ae_address: 'ak_me',
};
const NEWEST = metadata(200, PUBLISHED);
const OUTDATED = metadata(100, { name: 'Alice', lud16: 'old@wallet.example' });

/** What each relay answers with, in the order the answers arrive. */
let answers: NostrEvent[];
let published: NostrEvent[];
const lastPublished = () => JSON.parse(published.at(-1)!.content);

beforeEach(() => {
  setChatStore(createInMemoryKeyValueStore());
  answers = [NEWEST];
  published = [];
  chat.profile = null;
  chat.profileService = new ProfileService({
    fetchEvents: async () => answers,
    publishEvent: async (event: NostrEvent) => { published.push(event); },
  } as unknown as NostrClient, { getPublicKey: async () => 'me' } as unknown as NostrIdentityProvider);
});
afterEach(() => clearChatStore());

function open() {
  const onOpenChange = vi.fn();
  const dialog = () => <EditProfileDialog open onOpenChange={onOpenChange} />;
  const view = render(dialog());
  return {
    profileArrives: (event: NostrEvent) => {
      chat.profile = eventToProfile(event);
      view.rerender(dialog());
    },
    closed: () => waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false)),
  };
}
const type = (field: string, value: string) => fireEvent.change(
  screen.getByLabelText(field),
  { target: { value } },
);
const save = () => fireEvent.click(screen.getByRole('button', { name: 'Save' }));

describe('publishing an edited profile', () => {
  it('keeps everything else when saved before the profile has loaded', async () => {
    const { closed } = open();
    type('Name', 'Alice B.');
    save();
    await closed();

    expect(lastPublished()).toEqual({ ...PUBLISHED, name: 'Alice B.' });
  });

  it('keeps what was typed when the profile loads, and fills in the rest', async () => {
    const { profileArrives, closed } = open();
    type('Name', 'Alice B.');
    // Tried and taken back, so not an edit.
    type('About', 'x');
    type('About', '');
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(screen.getByRole('checkbox'));
    profileArrives(NEWEST);

    expect(screen.getByLabelText('Name')).toHaveValue('Alice B.');
    expect(screen.getByLabelText('About')).toHaveValue('About me');
    expect(screen.getByLabelText('Picture URL')).toHaveValue(PUBLISHED.picture);
    expect(screen.getByRole('checkbox')).toBeChecked();

    save();
    await closed();
    expect(lastPublished()).toEqual({ ...PUBLISHED, name: 'Alice B.' });
  });

  it('clears a field that was emptied', async () => {
    const { profileArrives, closed } = open();
    profileArrives(NEWEST);
    type('About', '');
    save();
    await closed();

    expect(lastPublished()).toEqual({ ...PUBLISHED, about: '' });
  });

  it('publishes nothing when nothing was edited', async () => {
    const { profileArrives, closed } = open();
    profileArrives(NEWEST);
    save();
    await closed();

    expect(published).toEqual([]);
  });

  it.each([
    ['first', [NEWEST, OUTDATED]],
    ['last', [OUTDATED, NEWEST]],
  ])('builds on the newest profile when the relay that has it answers %s', async (_, inOrder) => {
    answers = inOrder;
    const { closed } = open();
    type('Name', 'Alice B.');
    save();
    await closed();

    expect(lastPublished()).toEqual({ ...PUBLISHED, name: 'Alice B.' });
  });

  it('is newer than the profile it replaces, also when that came from a clock ahead of this one', async () => {
    const ahead = Math.floor(Date.now() / 1000) + 600;
    answers = [metadata(ahead, PUBLISHED)];
    const { closed } = open();
    type('Name', 'Alice B.');
    save();
    await closed();

    expect(published[0].created_at).toBe(ahead + 1);
    expect(lastPublished()).not.toHaveProperty('createdAt');
  });
});
