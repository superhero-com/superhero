import { expect, test, type Page } from '@playwright/test';

test.use({ baseURL: process.env.PLAYWRIGHT_BASE_URL || 'http://localhost:5173' });

const feedButton = (page: Page) => page.locator('button[aria-controls="feed-composer"]');
const practiceButton = (page: Page, name: string) => page.getByRole('button', { name, exact: true }).click();

test('a first visit loads only the welcome route, which is skippable and replayable', async ({ page }) => {
  const assets: string[] = [];
  page.on('request', (r) => assets.push(new URL(r.url()).pathname));
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(/own your voice/i);
  expect(assets.filter((name) => name === '/manifesto/start/hero.webp')).toHaveLength(1);
  expect(assets.filter((name) => /\/(FeedList|Practice|CreatePost|RightRail)[.-]/.test(name))).toEqual([]);
  await page.getByRole('link', { name: 'Skip to feed' }).click();
  await expect(feedButton(page)).toBeVisible();
  await page.goto('/');
  await expect(feedButton(page)).toBeVisible();
  await page.getByRole('button', { name: 'More', exact: true }).click();
  await expect(page.getByRole('link', { name: 'Swap', exact: true })).toHaveCount(0);
  await page.getByRole('link', { name: 'Start here' }).click();
  await expect(page.locator('.start-panels > *')).toHaveCount(4);
});

test('guests can visit rankings and opt into public stats without enabling Swap', async ({ page }) => {
  const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
  const address = 'ak_wfkC73Fw4tLgRQLRR3xyVv6tnrBiV1jkdZqE1Go5eDLAMPp99';
  await page.route('**/api/social-graph/page?*', (route) => route.fulfill({
    json: { items: [{ Follow: ['ak_reader', address] }], next_cursor: null },
  }));
  await page.route('**/api/profile?*', (route) => route.fulfill({
    json: [{ address, public_name: 'hero.chain' }],
  }));
  let reports = 0;
  await page.route('**/api/posts/analytics?*', (route) => {
    reports += 1;
    return route.fulfill({ json: [{ date: yesterday, total_posts: 6, total_comments: 3 }] });
  });
  await page.route('**/api/analytics?*', (route) => route.fulfill({ json: [] }));
  await page.route('**/api/posts/analytics/top-topics?*', (route) => route.fulfill({ json: [] }));
  await page.goto('/leaderboard?by=followers');
  await expect(page).toHaveURL(/by=followers&view=leaderboard/);
  await expect(page.getByRole('link', { name: /hero.chain/ })).toHaveAttribute('href', `/users/${address}`);
  await expect(page.getByRole('link', { name: 'Community stats' })).toHaveCount(0);
  await page.goto('/stats');
  await page.locator('main.pulse').getByRole('button', { name: 'Settings' }).click();
  expect(reports).toBe(0);
  await page.getByRole('switch', { name: 'Show community stats' }).click();
  await page.getByRole('button', { name: 'Save changes' }).click();
  await page.getByRole('button', { name: /Replies 3/ }).click();
  await page.getByRole('button', { name: '7 days' }).click();
  const chart = page.getByRole('group', { name: 'Replies' });
  await expect(chart.getByRole('button')).toHaveCount(7);
  await page.reload();
  await expect(page.getByRole('button', { name: 'Posts 6', exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Swap', exact: true })).toHaveCount(0);
});

test('Discover connects highlights, follows, community funds, search and rankings', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  const items = [
    {
      name: 'ART', sale_address: 'ct_art', holders_count: 2, dao_balance: '1000000000000000000',
    },
    { name: 'MUSIC', sale_address: 'ct_music', holders_count: 3 },
  ];
  await page.route('**/api/tokens?*', (route) => route.fulfill({
    json: { items, meta: { totalItems: items.length, currentPage: 1, totalPages: 1 } },
  }));
  await page.route('**/api/social-graph/page?*', (route) => route.fulfill({
    json: { items: [], next_cursor: null },
  }));
  await page.route('**/api/posts/popular?*', (route) => route.fulfill({ json: { items: [] } }));
  await page.goto('/trends/tokens');
  const spot = page.locator('.discover-spot');
  await expect(spot.getByRole('heading')).toHaveText('#MUSIC');
  await spot.getByRole('button', { name: 'Next pick' }).click();
  await expect(spot.getByRole('link')).toHaveAttribute('href', '/trends/tokens/ART');
  await spot.locator('.sh-follow').click();
  await spot.getByRole('button', { name: 'Next pick' }).click();
  await expect(spot.getByRole('link')).toHaveAttribute('href', '/trends/dao/ct_art');
  await spot.getByRole('button', { name: 'Surprise me' }).click();
  await expect(spot.getByRole('link')).toHaveAttribute('href', /trends\/tokens/);
  await page.reload();
  await expect(spot.getByRole('heading')).toHaveText('#ART');
  await page.locator('.discover-select select').selectOption('replies');
  await page.getByRole('link', { name: 'See all rankings' }).click();
  const replies = page.getByRole('button', { name: 'Most replied to' });
  await expect(replies).toHaveAttribute('aria-pressed', 'true');
  const search = page.getByLabel('Search hashtags, people or posts');
  await expect(search).toBeInViewport();
  await search.fill('art');
  await expect(page).toHaveURL(/q=art/);
  await search.clear();
  await expect(replies).toHaveAttribute('aria-pressed', 'true');
});

test('direct composition is never redirected', async ({ page }) => {
  await page.goto('/?post=new');
  await expect(page.locator('#feed-composer textarea')).toBeVisible();
});

test('guest authors can preview and resume without signing', async ({ page }) => {
  await page.goto('/articles/new');
  const title = page.getByLabel('Title', { exact: true });
  const body = page.getByRole('textbox', { name: 'Article', exact: true });
  await title.fill('New music');
  await body.fill('A **first** show');
  await page.getByRole('tab', { name: 'Preview' }).click();
  await expect(page.locator('.article-editor__preview strong')).toHaveText('first');
  await page.getByRole('button', { name: 'Save draft' }).click();
  await expect(page.getByText('Draft saved in this browser.')).toBeVisible();
  await page.reload();
  await expect(body).toHaveValue('A **first** show');
  await expect(page.getByRole('button', { name: 'Publish', exact: true })).toHaveCount(0);
  await page.goto('/?post=new');
  const post = page.locator('#feed-composer textarea').first();
  await post.fill('See you there #MUSIC');
  await expect(page.getByText(/Draft saved in this tab/).first()).toBeVisible();
  await page.reload();
  await expect(post).toHaveValue('See you there #MUSIC');
});

test('local topics request real feed filters, persist and can be cleared', async ({ page }) => {
  const filters: string[] = [];
  await page.route('**/api/posts?*', (route) => {
    const params = new URL(route.request().url()).searchParams;
    if (params.has('topics')) filters.push(params.get('topics')!);
    return route.fulfill({ json: { items: [], meta: { currentPage: 1, totalPages: 1 } } });
  });
  await page.goto('/');
  await page.getByRole('link', { name: /find communities to follow/i }).click();
  await practiceButton(page, '#ART');
  await practiceButton(page, '#MUSIC');
  await page.reload();
  await expect(page.getByRole('button', { name: '#MUSIC' })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('link', { name: 'See my feed' }).click();
  await expect(page.getByText('No posts in English yet')).toBeVisible();
  expect(filters).toEqual(['MUSIC,ART']);
  await practiceButton(page, 'Show all languages');
  await expect(page.getByText(/No posts from your communities/)).toBeVisible();
  expect(filters).toEqual(['MUSIC,ART', 'MUSIC,ART']);
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'My communities' })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('link', { name: 'Manage' }).click();
  await practiceButton(page, '#ART');
  await practiceButton(page, '#MUSIC');
  await page.getByRole('link', { name: 'Show all posts' }).click();
  await expect(feedButton(page)).toBeVisible();
  await expect(page.locator('.my-communities')).toHaveCount(0);
});

test('one community list keeps bookmarks, follows and the feed in sync', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('sh:interests:v1', JSON.stringify(['MUSIC']));
    localStorage.setItem('sh:saved:trends:v1', JSON.stringify([
      { id: 'MUSIC', label: '#MUSIC' }, { id: 'ART', label: '#ART' },
    ]));
  });
  await page.goto('/trends/tokens');
  const list = page.getByRole('region', { name: 'My communities' });
  await expect(list.getByRole('link', { name: '#MUSIC' })).toHaveCount(1);
  await expect(list.getByRole('link', { name: '#ART' })).toHaveAttribute('href', '/trends/tokens/ART');
  await list.getByRole('link', { name: 'Manage' }).click();
  await practiceButton(page, '#ART');
  await practiceButton(page, 'Back');
  await expect(page).toHaveURL(/trends\/tokens$/);
  await page.reload();
  await expect(list.getByText('#ART')).toHaveCount(0);
  await list.getByRole('link', { name: 'My communities' }).click();
  await expect(page).toHaveURL(/sortBy=interests/);
  await expect(list.getByRole('button', { name: 'My communities' })).toHaveAttribute('aria-pressed', 'true');
  await expect(list.getByText('#MUSIC')).toBeVisible();
});

[1280, 360].forEach((width) => {
  test(`creators can start in Studio before connecting at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.goto('/trends/tokens');
    await practiceButton(page, 'Create');
    await page.getByRole('menuitem', { name: 'Creator Studio' }).click();
    await expect(page).toHaveURL(/shorts\/studio$/);
    const formats = page.locator('.studio-formats');
    await expect(formats.locator('a')).toHaveCount(3);
    await expect(formats.getByRole('link', { name: /Write a post/i })).toHaveAttribute('href', '/?post=new');
    await expect(formats.getByRole('link', { name: /Write an article/i })).toHaveAttribute('href', '/articles/new');
    await formats.getByRole('link', { name: /Upload a Short/i }).click();
    await expect(page.locator('.su-file-input')).toHaveCount(1);
    await expect(page.locator('.su-steps')).toBeVisible();
    await expect(page.locator('.ss-layout')).toBeVisible();
    const fits = await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    );
    expect(fits).toBe(true);
    await page.locator('.ss-sidebar').getByRole('link', { name: 'Analytics' }).click();
    await expect(page).toHaveURL(/studio\/analytics$/);
    await expect(page.getByRole('heading', { name: 'Analytics', level: 1 })).toBeVisible();
    await page.locator('.ss-sidebar').getByRole('link', { name: 'Content' }).click();
    await expect(page).toHaveURL(/studio\/content$/);
    if (width === 360) {
      await practiceButton(page, 'Create');
      await expect(page.getByRole('menuitem', { name: 'Upload a Short' })).toBeVisible();
    }
  });
});

test('practice vote updates the community fund for both outcomes', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('link', { name: 'Try a demo' }).click();
  await expect(page.getByText(/Practice only/)).toBeVisible();
  await expect(page.locator('.practice-ledger')).toContainText('#MUSIC community fund');
  await expect(page.locator('.practice-ledger')).toContainText('1,999.90 AE');
  await practiceButton(page, 'Practice buying #MUSIC');
  await expect(page.locator('.practice-ledger')).toContainText('2,000.00 AE');
  await page.getByText('How does voting work?').click();
  await expect(page.locator('.practice-rules')).toContainText('555 AE');
  await practiceButton(page, 'Vote yes');
  await expect(page.locator('.practice-tally')).toContainText('60% yes · 40% no');
  await expect(page.locator('.practice-ledger')).toContainText('800.00 AE');
  await expect(page.getByRole('link', { name: 'Explore #MUSIC' })).toHaveAttribute('href', '/trends/tokens/MUSIC');
  await practiceButton(page, 'Play again');
  await practiceButton(page, 'Practice buying #MUSIC');
  await practiceButton(page, 'Vote no');
  await expect(page.locator('.practice-tally')).toContainText('40% yes · 60% no');
  await expect(page.locator('.practice-ledger')).toContainText('2,000.00 AE');
  await expect(page.getByText(/without approval/)).toBeVisible();
});

test('switch stories, sign a sample poster, tip and send a mock meetup invite on mobile', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/welcome?demo=art');
  await practiceButton(page, 'Orbit');
  await expect(page.locator('.practice-ledger')).toContainText('Orbit');
  await practiceButton(page, 'Sign a practice post');
  await practiceButton(page, '5 AE');
  await practiceButton(page, 'Tip 5 AE in demo');
  await expect(page.locator('.practice-ledger')).toContainText('Artist +5 AE');
  await page.getByRole('link', { name: '#TECH', exact: true }).click();
  await practiceButton(page, 'Code club');
  await practiceButton(page, 'Launch demo club');
  await practiceButton(page, 'Sunday');
  await practiceButton(page, 'Send practice invite');
  await expect(page.locator('.practice-ledger')).toContainText('Sunday');
  await expect(page.locator('.practice-ledger')).toContainText('Code club');
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('the mobile Create menu links directly to each action', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await page.goto('/welcome');
  await practiceButton(page, 'Create');
  await expect(page.getByRole('menuitem')).toHaveCount(6);
  const actions = [
    ['Write a post', '/?post=new'], ['Write an article', '/articles/new'],
    ['Upload a Short', '/shorts/studio/upload'], ['Launch a community', '/trends/create'],
    ['Propose a project', '/trends/daos?create=1'], ['Creator Studio', '/shorts/studio'],
  ];
  await Promise.all(actions.map(([name, path]) => (
    expect(page.getByRole('menuitem', { name })).toHaveAttribute('href', path)
  )));
  await page.getByRole('menuitem', { name: 'Propose a project' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(/propose a project/i);
});

const layouts = [['en', 1024], ['ru', 360], ['zh', 390], ['ar', 320]] as const;
layouts.forEach(([language, width]) => {
  test(`renders the first visit and practice in ${language} at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 760 });
    await page.addInitScript((lang) => localStorage.setItem('lng', lang), language);
    await page.goto('/welcome');
    await expect(page.locator('html')).toHaveAttribute('lang', language);
    await expect(page.locator('.start-panels > *')).toHaveCount(4);
    await expect(page.locator('main')).not.toContainText('welcome.');
    await page.locator('.start-intro .ink-action').click();
    await expect(page.locator('.practice-note')).toBeVisible();
    await expect(page.locator('main')).not.toContainText('welcome.');
    const sheet = page.locator('.start-sheet');
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    expect(await sheet.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    expect(overflow).toBeLessThanOrEqual(1);
  });
});
