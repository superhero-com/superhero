import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import {
  describe, expect, it, vi,
} from 'vitest';
import { changeLanguage } from '@/i18n';
import AccountFeed from '../AccountFeed';
import ProfileLaunchRail from '../ProfileLaunchRail';
import { profileLaunchQuery } from '../profileLaunchQuery';

const launches = vi.hoisted(() => [
  {
    name: 'MUSIC', address: 'ct_music', holders_count: 4, created_at: '2026-04-12',
  },
  {
    name: 'ART', address: 'ct_art', holders_count: 0, created_at: '2026-04-11',
  },
  {
    name: '设计', address: 'ct_design', holders_count: 1, created_at: '2026-04-10',
  },
  {
    name: 'NEWS', address: 'ct_news', holders_count: 2, created_at: '2026-04-09',
  },
]);

vi.mock('@/api/backend', () => ({
  SuperheroApi: { listTokens: async () => ({ items: launches }) },
}));
vi.mock('@/api/generated/services/PostsService', () => ({
  PostsService: { listAll: async () => ({ items: [] }) },
}));
vi.mock('@/features/social/components/ReplyToFeedItem', () => ({ default: () => null }));
vi.mock('@/features/social/components/PostSkeleton', () => ({ default: () => null }));

describe('Profile launches', () => {
  it('groups launches without hiding the link to an older community', async () => {
    await changeLanguage('en');
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter>
          <AccountFeed address="ak_creator" tab="feed" />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    const more = await screen.findByRole('button', { name: 'Show 1 more' });
    expect(screen.getByText('#设计').closest('a')).toHaveAttribute('href', `/trends/tokens/${encodeURIComponent('设计')}`);
    expect(screen.queryByText('#NEWS')).toBeNull();
    fireEvent.click(more);
    expect(screen.getByText('#NEWS').closest('a')).toHaveAttribute('href', '/trends/tokens/NEWS');
    expect(more).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(more);
    expect(screen.queryByText('#NEWS')).toBeNull();
  });

  it('shows only the current creator’s listed launches from the shared query', () => {
    const client = new QueryClient();
    client.setQueryData(profileLaunchQuery('ak_creator').queryKey, {
      items: [launches[0], { ...launches[1], unlisted: true }],
    });
    const view = (address: string) => (
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <ProfileLaunchRail address={address} />
        </MemoryRouter>
      </QueryClientProvider>
    );
    const { rerender } = render(view('ak_creator'));
    expect(screen.getByText('#MUSIC').closest('a')).toHaveAttribute('href', '/trends/tokens/MUSIC');
    expect(screen.queryByText('#ART')).toBeNull();
    rerender(view('ak_someone_else'));
    expect(screen.queryByText('#MUSIC')).toBeNull();
  });
});
