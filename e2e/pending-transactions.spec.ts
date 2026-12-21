import { expect, test } from '@playwright/test';

const WALLET = 'ak_gAWT7XdGs2wtyCMPJe1K1SneofRFeDGf6Sp5ueftdev36XwHH';
const STORE = '/src/features/pending-transactions/store.ts';
const LEGACY = 'superhero:pending-transactions:v1';
const PROFILE = `/users/${WALLET}?edit=x`;
const SANDBOX = '/pending-transactions-test';

test.beforeEach(async ({ context }) => {
  await context.addInitScript(() => {
    Object.defineProperty(globalThis, 'process', { value: { env: { VITE_X_OAUTH_CLIENT_ID: 'playwright' } } });
  });
});

test('an X link and unlink in separate tabs leave the profile ready to link again', async ({ context, page }) => {
  test.setTimeout(60_000);
  let username: string | null = null;
  const cors = {
    'access-control-allow-origin': '*',
    'access-control-allow-headers': 'content-type',
    'access-control-allow-methods': 'GET, POST, OPTIONS',
  };
  await context.addInitScript((account) => {
    localStorage.setItem('onboarding:skip', 'true');
    localStorage.setItem('account:activeAccount', JSON.stringify(account));
    localStorage.setItem('i18nextLng', 'en');
  }, WALLET);
  await context.route('**/src/config.ts', async (route) => {
    const response = await route.fetch();
    const source = await response.text();
    await route.fulfill({ response, body: source.replace(/X_OAUTH_CLIENT_ID: [^\r\n]+,/, 'X_OAUTH_CLIENT_ID: "playwright",') });
  });
  await context.route('**/src/hooks/useProfile.ts', async (route) => {
    const response = await route.fetch();
    const source = await response.text();
    await route.fulfill({
      response,
      body: source
        .replace(/\bcompleteXAddressLink,/, 'completeXAddressLink: async () => "th_link",')
        .replace(/\bunlinkXAccount,/, 'unlinkXAccount: async () => "th_unlink",'),
    });
  });
  await context.route((url) => url.pathname.startsWith('/api/'), async (route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname.endsWith('/address-links/x/claim')) {
      await route.fulfill({ headers: cors, json: { value: 'moontest', nonce: 1 } });
    } else if (pathname.endsWith(`/accounts/${WALLET}`)) {
      await route.fulfill({ headers: cors, json: { address: WALLET, links: { x: username } } });
    } else await route.fulfill({ headers: cors, json: { data: [] } });
  });
  await context.route('**/v3/transactions/**', (route) => route.fulfill({
    headers: cors, json: { block_height: 1 },
  }));
  await context.route('https://x.com/i/oauth2/authorize?**', (route) => {
    const authorize = new URL(route.request().url());
    const callback = new URL(authorize.searchParams.get('redirect_uri')!);
    callback.searchParams.set('state', authorize.searchParams.get('state')!);
    callback.searchParams.set('code', 'test');
    return route.fulfill({ status: 302, headers: { location: callback.toString() } });
  });

  const second = await context.newPage();
  await Promise.all([page.goto(PROFILE), second.goto(PROFILE)]);
  const link = (tab: typeof page) => tab.getByRole('button', { name: 'Link account', exact: true });
  await expect(link(second)).toBeEnabled();
  await link(page).click();
  await page.getByRole('button', { name: /sign in wallet to link/i }).click();
  await expect(page.getByText(/confirming on the blockchain/i).first()).toBeVisible();
  await expect(link(second)).toBeHidden();
  username = 'moontest';
  await expect(page.getByRole('heading', { name: 'X account linked' })).toBeVisible({ timeout: 15_000 });

  await second.getByRole('button', { name: 'Unlink @moontest' }).click();
  await second.getByRole('button', { name: 'Unlink', exact: true }).click();
  await expect(second.getByRole('dialog', { name: 'SuperheroID' }).getByText(/unlinking @moontest/i)).toBeVisible();
  username = null;
  await expect(link(second)).toBeEnabled({ timeout: 15_000 });
  await second.goto(PROFILE);
  await expect(link(second)).toBeEnabled();
  await expect(second.getByLabel('Dismiss notification')).toHaveCount(0);
});

test.describe('shared pending storage', () => {
  test.beforeEach(async ({ context }) => {
    await context.route(`**${SANDBOX}`, (route) => route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }));
  });

  test('shrinks full legacy storage and honors settlement by an old tab', async ({ context, page }) => {
    const old = await context.newPage();
    await Promise.all([old.goto(SANDBOX), page.goto(SANDBOX)]);
    await old.evaluate((key) => {
      localStorage.setItem(key, JSON.stringify(['th_settled', 'th_old_tab'].map((txHash) => ({
        kind: 'create_post', txHash, account: 'ak_test', startedAt: Date.now(), step: 'sent', meta: {},
      }))));
      let space = 0;
      for (let increment = 1024 * 1024; increment >= 1; increment /= 2) {
        try {
          localStorage.setItem('fill', 'x'.repeat(space + increment));
          space += increment;
          increment *= 2;
        } catch {
          // Try a smaller increment to exhaust the actual quota.
        }
      }
    }, LEGACY);
    await page.evaluate(async (url) => {
      (await import(url)).removePendingTransaction('th_settled');
    }, STORE);
    expect(await old.evaluate(
      (key) => JSON.parse(localStorage.getItem(key)!).map(({ txHash }) => txHash),
      LEGACY,
    )).toEqual(['th_old_tab']);
    await page.close();
    await old.evaluate((key) => {
      localStorage.removeItem(key);
      localStorage.removeItem('fill');
    }, LEGACY);
    const reloaded = await context.newPage();
    await reloaded.goto(SANDBOX);
    const pending = await reloaded.evaluate(
      async (url) => (await import(url)).listPendingTransactions(),
      STORE,
    );
    expect(pending).toEqual([]);
  });
});
