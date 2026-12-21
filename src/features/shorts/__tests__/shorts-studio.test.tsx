import {
  act, fireEvent, render, screen, within,
} from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import {
  describe, expect, it, vi,
} from 'vitest';
import { changeLanguage } from '@/i18n';
import { ShortsStudio } from '../shorts-studio';
import type { Performance, Short } from '../types';

vi.mock('@/components/layout/app-header/HeaderWalletButton', () => ({ default: () => <button type="button">Shared wallet</button> }));
const summary = {
  views: 4,
  reach: 2,
  watchSeconds: 12,
  watchHours: 12 / 3600,
  averageSeconds: 3,
  completion: 0,
  retention: [],
};
const performance: Performance = {
  days: 28,
  start: 1,
  end: 100000,
  since: 1,
  timezone: 'UTC',
  retentionDays: 90,
  partial: false,
  previousPartial: false,
  generatedAt: 100,
  summary,
  previous: summary,
  series: [],
  sources: [],
  videos: {},
  previousFinance: { earned: '0', paidLikes: 0 },
  finance: {
    syncedAt: 100,
    stale: false,
    message: '',
    confirmationsRequired: 3,
    earned: '0.08',
    paidLikes: 1,
    pending: 0,
    entries: [
      {
        id: 'reward', action: 'PaidLike', tx: 'th_reward', at: 20, amountAe: '0.08', amount: '80000000000000000', actor: 'viewer', beneficiary: 'creator', confirmed: true, confirmations: 3, height: 1,
      },
      {
        id: 'claim', action: 'Claimed', tx: 'th_claim', at: 30, amountAe: '0.04', amount: '40000000000000000', actor: 'creator', beneficiary: 'creator', confirmed: true, confirmations: 3, height: 1,
      },
    ],
  },
};
const short = (n: number, publication: Short['publicationStatus'] = 'published'): Short => ({
  id: String(n),
  title: `Short ${n}`,
  topic: 'Art',
  creator: 'creator',
  status: publication === 'published' ? 'active' : 'ready',
  publicationStatus: publication,
  cid: '',
  bytes: 100,
  duration: 12,
  likes: n,
  views: 0,
  liked: false,
  mine: true,
  moderation: 'approved',
  createdAt: n,
  guidelines: { status: 'eligible' },
});
type State = Parameters<typeof ShortsStudio>[0]['s'];
const state = (section: string, extra: Partial<State> = {}): State => ({
  section,
  days: 28,
  authenticated: true,
  busy: false,
  dashboard: {
    shorts: [short(1), short(2, 'draft')],
    account: {
      address: 'creator', wallet: '1', earned: '0.08', claimed: '0.04', available: '0.04', previousAvailable: '0',
    },
    totalLikes: 3,
    totalViews: 4,
    receipts: [],
  },
  performance,
  refreshNow: vi.fn(),
  refreshPerformance: vi.fn(),
  setDays: vi.fn(),
  setClaimReview: vi.fn(),
  claimPrevious: vi.fn(),
  clearMessage: vi.fn(),
  ...extra,
} as unknown as State);
const Search = () => <output>{useLocation().search}</output>;
const studio = (s: State, query = '') => render(<MemoryRouter initialEntries={[`/shorts/studio/${s.section === 'overview' ? '' : s.section}${query}`]}><ShortsStudio s={s} /></MemoryRouter>);

describe('Creator Studio workflows', () => {
  it('finds a topic by its translated name and by its title', async () => {
    const library = [{ ...short(1), topic: 'Music' }, short(2), { ...short(3), title: 'Моя музыка' }];
    const found = () => ['Short 1', 'Short 2', 'Моя музыка'].filter((title) => screen.queryByText(title));
    studio(state('content', {
      config: { topics: ['All', 'Art', 'Music'] } as State['config'],
      dashboard: { ...state('content').dashboard!, shorts: library },
    }), `?q=${encodeURIComponent('музык')}`);
    expect(found()).toEqual(['Моя музыка']);
    try {
      await act(async () => { await changeLanguage('ru'); });
      expect(found()).toEqual(['Short 1', 'Моя музыка']);
      fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Music' } });
      expect(found()).toEqual(['Short 1']);
    } finally { await act(async () => { await changeLanguage('en'); }); }
  });

  it('focuses on audience metrics without exposing legacy reward balances', () => {
    studio(state('overview', {
      dashboard: { ...state('overview').dashboard!, account: { ...state('overview').dashboard!.account, rewardAccounts: [{ contract: 'ct_earlier', available: '0.16' }] } },
    }));
    expect(screen.getByText('Browser reach')).toBeVisible();
    expect(screen.getByText('Completion rate')).toBeVisible();
    expect(screen.queryByText(/Paid Likes|Creator earnings|AVAILABLE TO CLAIM|Earlier rewards/i))
      .not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Revenue|claim rewards/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Available rewards' })).not.toBeInTheDocument();
  });

  it('keeps overview concise with real next actions and a separate analytics destination', () => {
    studio(state('overview'));
    expect(screen.getByRole('heading', { name: 'Latest Shorts' })).toBeVisible();
    expect(screen.getByRole('link', { name: /1 draft to revisit/ })).toHaveAttribute('href', '/shorts/studio/content?status=draft');
    expect(screen.getByRole('link', { name: /Explore audience analytics/ })).toHaveAttribute('href', '/shorts/studio/analytics');
    expect(screen.queryByText('AUDIENCE RETENTION')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Review claim' })).not.toBeInTheDocument();
  });
  it('filters by publication status even when a private draft is eligible for the feed', () => {
    studio(state('content'));
    fireEvent.click(screen.getByRole('button', { name: 'Drafts 1' }));
    const library = screen.getByRole('region', { name: 'Content library' });
    expect(within(library).getByText('Short 2')).toBeVisible();
    expect(within(library).queryByText('Short 1')).not.toBeInTheDocument();
    expect(within(library).getByText('Only you can see this')).toBeVisible();
    expect(within(library).queryByRole('link', { name: 'Watch Short 2' })).not.toBeInTheDocument();
    fireEvent.change(screen.getByRole('textbox', { name: 'Search your Shorts' }), { target: { value: 'unmatched' } });
    expect(screen.getByText('No matching Shorts')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(screen.getByText('Short 1')).toBeVisible();
  });
  it('does not treat an omitted video breakdown as zero or offer an incomplete views sort', () => {
    studio(state('content', {
      performance: {
        ...performance,
        videos: { 1: summary },
        videoBreakdown: { total: 121, returned: 100, complete: false },
      },
    }), '?sort=views');
    expect(screen.getByRole('combobox', { name: 'Sort by' })).toHaveValue('newest');
    expect(screen.getByRole('button', { name: 'Views' })).toBeDisabled();
    expect(screen.getByRole('option', { name: 'Most views' })).toBeDisabled();
    const rows = screen.getAllByRole('row');
    const missing = rows.find((row) => within(row).queryByText('Short 2'))!;
    expect(missing.querySelector('.ss-content-views')).toHaveTextContent('—');
    const measured = rows.find((row) => within(row).queryByText('Short 1'))!;
    expect(measured.querySelector('.ss-content-views')).toHaveTextContent('4');
    expect(screen.getByText(/Some video totals aren’t loaded/)).toBeVisible();
  });
  it('sorts and paginates the complete library beyond 50 Shorts', () => {
    const s = state('content');
    s.dashboard!.shorts = Array.from({ length: 55 }, (_, i) => short(i + 1));
    studio(s, '?page=6');
    expect(screen.getByText('51–55 of 55 Shorts')).toBeVisible();
    expect(screen.getByText('Short 1')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled();
    fireEvent.change(screen.getByRole('combobox', { name: 'Sort by' }), { target: { value: 'oldest' } });
    expect(screen.getByText('1–10 of 55 Shorts')).toBeVisible();
    const rows = screen.getAllByRole('row');
    expect(within(rows[1]).getByText('Short 1')).toBeVisible();
    fireEvent.change(screen.getByRole('combobox', { name: 'Sort by' }), { target: { value: 'likes' } });
    expect(within(screen.getAllByRole('row')[1]).getByText('Short 55')).toBeVisible();
  });
  it('does not turn unavailable views into zeros and offers a retry', () => {
    const s = state('content', { performance: undefined, performanceError: 'Offline' });
    studio(s);
    expect(screen.getAllByText('—')).toHaveLength(2);
    expect(screen.getByRole('option', { name: 'Most views' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Retry views' }));
    expect(s.refreshPerformance).toHaveBeenCalledOnce();
  });
  it('replaces failed dashboard loading with recovery and labels stale account data', () => {
    const s = state('overview', { dashboardError: 'Unable to load account', dashboard: undefined });
    const { unmount } = studio(s);
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(s.refreshNow).toHaveBeenCalledOnce();
    unmount();
    studio(state('overview', { dashboardError: 'Account is stale' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Account is stale');
  });
  it('offers the guest wallet chooser in the sidebar and welcome panel', () => {
    studio(state('overview', { authenticated: false, actor: '' }));
    expect(within(screen.getByRole('complementary')).getByRole('button', { name: 'Shared wallet' })).toBeVisible();
    expect(within(screen.getByRole('main')).getByRole('button', { name: 'Connect wallet' })).toBeVisible();
    expect(screen.queryByText('0.04 AE')).not.toBeInTheDocument();
  });
  it('switches analytics sections and selects the metric drawn in the chart', () => {
    studio(state('analytics', { performance: { ...performance, series: [{ ...summary, at: 1 }] } }));
    expect(screen.getByRole('img', { name: /Daily views/ })).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: /Watch time/ }));
    expect(screen.getByRole('img', { name: /Daily watch time/ })).toBeVisible();
    const navigation = screen.getByRole('navigation', { name: 'Analytics sections' });
    fireEvent.click(within(navigation).getByRole('link', { name: 'Reach' }));
    expect(within(navigation).getByRole('link', { name: 'Reach' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('button', { name: /Browser reach/ })).toBeVisible();
    expect(screen.queryByRole('button', { name: /Creator earnings/ })).not.toBeInTheDocument();
    fireEvent.click(within(navigation).getByRole('link', { name: 'Engagement' }));
    fireEvent.click(screen.getByRole('button', { name: /Average view duration/ }));
    expect(screen.getByRole('img', { name: /Daily average view duration/ })).toBeVisible();
    expect(screen.getByRole('heading', { name: 'Audience retention' })).toBeVisible();
  });
  it.each([[true, 7, false], [false, 0, false], [false, 7, true]] as const)('shows historical Saved only with public views (%s, %s)', (suppressed, views, visible) => {
    studio(state('analytics', {
      performance: { ...performance, sources: [{ source: 'saved', views, suppressed }] },
    }));
    expect(!!screen.queryByText('Saved')).toBe(visible);
  });
  it('keeps missing measurements and legacy earnings out of the chart', () => {
    studio(state('analytics', {
      performance: {
        ...performance,
        since: 200000000,
        series: [{ ...summary, at: 1 }],
        finance: { ...performance.finance, stale: true },
        sources: [{ source: 'search', views: 99, suppressed: true }],
      },
    }));
    expect(screen.queryByRole('img', { name: /Daily views/ })).not.toBeInTheDocument();
    expect(screen.getByText('Not enough data')).toBeVisible();
    expect(screen.queryByText('99')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Creator earnings/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('img', { name: /Daily creator earnings/ })).not.toBeInTheDocument();
  });
  it('displays watch hours consistently in the metric and daily chart without changing average duration units', () => {
    const measured = {
      ...summary, views: 270, watchSeconds: 5400, watchHours: 1.5, averageSeconds: 20,
    };
    studio(state('analytics', {
      performance: { ...performance, summary: measured, series: [{ ...measured, at: 1 }] },
    }), '?analytics=engagement');
    expect(within(screen.getByRole('button', { name: /Watch time/ })).getByText('1.5 h')).toBeVisible();
    expect(within(screen.getByRole('button', { name: /Average view duration/ })).getByText('20s')).toBeVisible();
    fireEvent.click(screen.getByText('View daily data'));
    expect(within(screen.getByRole('table')).getByText('1.5 h')).toBeVisible();
    expect(screen.getByText(/Watch hours equal watch seconds divided by 3,600/)).toBeVisible();
  });
  it('opens a Short directly in analytics and keeps management actions in Details', () => {
    studio(state('video', { videoId: '1' }), '?panel=analytics&analytics=reach');
    expect(screen.getByRole('heading', { name: 'Short 1' })).toBeVisible();
    expect(screen.getByRole('button', { name: /Browser reach/ })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Withdraw' })).not.toBeInTheDocument();
    const navigation = screen.getByRole('navigation', { name: 'Short sections' });
    fireEvent.click(within(navigation).getByRole('link', { name: 'Details' }));
    expect(screen.getByRole('button', { name: 'Load private preview' })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Withdraw' })).not.toBeInTheDocument();
    expect(within(navigation).queryByRole('link', { name: 'Revenue' })).not.toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: 'Analytics sections' })).not.toBeInTheDocument();
  });
  it('sorts from table headings in both directions and links directly to analytics', () => {
    studio(state('content'));
    expect(screen.getByRole('link', { name: 'Analytics for Short 1' })).toHaveAttribute('href', '/shorts/studio/video/1?panel=analytics');
    fireEvent.click(screen.getByRole('button', { name: 'Date' }));
    expect(within(screen.getAllByRole('row')[1]).getByText('Short 1')).toBeVisible();
    expect(screen.getByRole('columnheader', { name: 'Date' })).toHaveAttribute('aria-sort', 'ascending');
    fireEvent.click(screen.getByRole('button', { name: 'Likes' }));
    expect(within(screen.getAllByRole('row')[1]).getByText('Short 2')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Likes' }));
    expect(within(screen.getAllByRole('row')[1]).getByText('Short 1')).toBeVisible();
  });
});

describe('Paged creator library', () => {
  const counts = {
    all: 121, published: 41, draft: 40, withdrawn: 40, restricted: 3, firstRestricted: 'older-issue',
  };
  const index = {
    height: 200, confirmedHeight: 198, syncedAt: 100, stale: false, confirmationsRequired: 3,
  };
  const data = {
    items: [{ ...short(107), periodViews: 42 }, { ...short(3), periodViews: 1 }], total: 121, counts, next: 'next-page', previous: 'previous-page', index, period: { days: 28, start: 0, end: 100 },
  };
  const config = { studioPaging: true } as State['config'];
  const read = {
    data, loading: false, error: '', retry: vi.fn(),
  };
  it('renders server order, complete counts and period views independently of the latest summary or analytics subset', () => {
    studio(state('content', { config, studioContent: read, performance: undefined }), '?sort=views');
    expect(screen.getByRole('button', { name: 'All Shorts 121' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Drafts 40' })).toBeVisible();
    const rows = screen.getAllByRole('row').slice(1);
    expect(within(rows[0]).getByText('Short 107')).toBeVisible();
    expect(within(rows[0]).getByText('42')).toBeVisible();
    expect(within(rows[1]).getByText('Short 3')).toBeVisible();
    expect(screen.getByText('Showing 2 of 121 Shorts')).toBeVisible();
    expect(screen.getByRole('option', { name: 'Most views' })).not.toBeDisabled();
  });
  it('returns a search to its first page when the language changes, but keeps an unfiltered page', async () => {
    const location = async (query: string) => {
      const view = render(
        <MemoryRouter initialEntries={[`/shorts/studio/content${query}`]}>
          <ShortsStudio s={state('content', { config, studioContent: read })} />
          <Search />
        </MemoryRouter>,
      );
      try {
        await act(async () => { await changeLanguage('ru'); });
        return screen.getByText(/^\?/).textContent;
      } finally {
        view.unmount();
        await changeLanguage('en');
      }
    };
    expect(await location('?q=art&status=draft&cursor=old-page')).toBe('?q=art&status=draft');
    expect(await location('?cursor=old-page')).toBe('?cursor=old-page');
  });
  it('shows placeholders or a recoverable error without claiming the library is empty', () => {
    const props = state('content', { config, studioContent: { ...read, data: undefined, loading: true } });
    const view = studio(props);
    expect(screen.getByText('Loading your content…')).toBeVisible();
    expect(screen.queryByText('Your next idea belongs here')).not.toBeInTheDocument();
    view.unmount();
    studio(state('content', { config, studioContent: { ...read, data: undefined, error: 'Network unavailable' } }), '?cursor=old-page');
    fireEvent.click(screen.getByRole('button', { name: 'Retry content' }));
    expect(read.retry).toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Return to first page' })).toBeVisible();
    expect(screen.queryByText('Your next idea belongs here')).not.toBeInTheDocument();
  });
  it('keeps creator totals visible while another filter loads without showing old rows', () => {
    const base = state('content');
    studio({
      ...base,
      config,
      dashboard: { ...base.dashboard!, library: counts },
      studioContent: { ...read, data: undefined, loading: true },
    }, '?status=withdrawn');
    expect(screen.getByRole('button', { name: 'All Shorts 121' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Withdrawn 40' })).toBeVisible();
    expect(screen.getByText('Loading your content…')).toBeVisible();
    expect(screen.queryByText('Short 107')).not.toBeInTheDocument();
    expect(screen.queryByText('No matching Shorts')).not.toBeInTheDocument();
  });
  it('uses whole-library next actions and can open a Short outside the summary', () => {
    const base = state('overview');
    const view = studio({ ...base, config, dashboard: { ...base.dashboard!, library: counts } });
    expect(screen.getByRole('link', { name: /40 drafts to revisit/ })).toBeVisible();
    expect(screen.getByRole('link', { name: /3 Shorts with a feed restriction/ })).toHaveAttribute('href', '/shorts/studio/video/older-issue');
    view.unmount();
    studio(state('video', {
      config,
      videoId: '107',
      studioVideo: {
        data: { video: short(107), index, period: data.period }, loading: false, error: '', retry: vi.fn(),
      },
    }));
    expect(screen.getByRole('heading', { name: 'Short 107' })).toBeVisible();
    expect(screen.queryByText('This Short is not in your creator account.')).not.toBeInTheDocument();
  });
  it('shows network lag explicitly and leaves unknown period values blank', () => {
    studio(state('content', { config, studioContent: { ...read, data: { ...data, index: { ...index, stale: true }, items: [short(107)] } } }));
    expect(screen.getByText(/Publication status and Likes are catching up/)).toBeVisible();
    expect(screen.getAllByRole('row')[1].querySelector('[data-label="Views · 28 days"]')).toHaveTextContent('—');
  });
  it('includes top performers older than the summary window', () => {
    studio(state('analytics', { config, performance: { ...performance, topShorts: [short(107)], videos: { 107: summary } } }));
    expect(screen.getByRole('link', { name: /Short 107/ })).toBeVisible();
  });
});
