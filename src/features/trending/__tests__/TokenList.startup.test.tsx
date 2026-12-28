import {
  act, render, screen, waitFor,
} from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { expect, it, vi } from 'vitest';

const listAll = vi.hoisted(() => vi.fn());
vi.mock('@/api/generated', () => ({ TokensService: { listAll } }));
vi.mock('@/features/discovery/CommunityLeaderboard', () => ({
  default: () => null, LeaderPreview: () => null,
}));
vi.mock('../api/trendsSearch', async (importOriginal) => ({
  ...await importOriginal<typeof import('../api/trendsSearch')>(),
  fetchPopularPosts: async () => ({ items: [] }),
}));
vi.mock('@/hooks/useCommunityFactory', () => ({
  useEnsureFactorySchemaLoaded: () => [{ name: 'WORDS' }, { name: 'CHINESE' }, { name: 'RUSSIAN' }],
}));
vi.mock('@/seo/Head', () => ({ Head: () => null }));
vi.mock('@/components/Trendminer/LatestTransactionsCarouselClassic', () => ({
  default: () => null,
}));
vi.mock('../components/TokenListTable', () => ({ default: () => null }));

const CurrentSearch = () => <output aria-label="Current search">{useLocation().search}</output>;

it.each([
  ['/trends/tokens?collection=CHINESE', 'CHINESE', '?collection=CHINESE'],
  ['/trends/tokens', 'RUSSIAN', ''],
])('keeps the tokens of %s when the translation arrives late', async (entry, collection, search) => {
  vi.stubGlobal('IntersectionObserver', class {
    observe = vi.fn();

    unobserve = vi.fn();

    disconnect = vi.fn();
  });
  listAll.mockReset().mockResolvedValue({
    items: [], meta: { currentPage: 1, totalPages: 1, totalItems: 0 },
  });
  localStorage.setItem('lng', 'ru');
  let releaseCopy!: () => void;
  const heldCopy = new Promise<void>((resolve) => { releaseCopy = resolve; });
  vi.doMock('@/locales/ru.json', async (importOriginal) => {
    await heldCopy;
    return importOriginal();
  });
  vi.resetModules();
  const { default: i18n, startupSwitch } = await import('@/i18n');
  const { default: TokenList } = await import('../views/TokenList');
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={[entry]}>
        <CurrentSearch />
        <TokenList />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  await waitFor(() => expect(listAll).toHaveBeenCalled());
  expect(i18n.language).toBe('en');

  await act(async () => {
    releaseCopy();
    await startupSwitch;
  });

  expect(i18n.language).toBe('ru');
  expect(screen.getByRole('status', { name: 'Current search' }).textContent).toBe(search);
  expect(new Set(listAll.mock.calls.map(([query]) => query.collection)))
    .toEqual(new Set([collection]));
});
