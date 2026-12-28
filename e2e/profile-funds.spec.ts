import { expect, test } from '@playwright/test';

test.use({ baseURL: process.env.PLAYWRIGHT_BASE_URL || 'http://localhost:5173' });

const account = 'ak_gAWT7XdGs2wtyCMPJe1K1SneofRFeDGf6Sp5ueftdev36XwHH';
const other = 'ak_46WPtSJH9Mc1rNbRaWo6k2v6Bm8dc1FuCFxS2n6gFo7M27Ucu';

[360, 1501].forEach((width) => {
  test(`view a public address QR and keep the connected wallet separate at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 864 });
    await page.addInitScript((address) => {
      // Exercise both copy buttons without touching the desktop clipboard.
      Object.defineProperty(navigator, 'clipboard', {
        value: { writeText: async (value: string) => sessionStorage.setItem('copied-address', value) },
      });
      localStorage.setItem('sh:welcome:v1', '1');
      localStorage.setItem('wallet:chainNames:checkedAt', JSON.stringify({ [address]: Date.now() }));
      localStorage.setItem('account:activeAccount', JSON.stringify(address));
      localStorage.setItem('wallet:chainNames', JSON.stringify({ [address]: 'connected-test.chain' }));
    }, account);
    await page.route(`**/api/accounts/${account}*`, (route) => route.fulfill({
      json: { address: account, chain_name: 'connected-test.chain' },
    }));
    await page.goto(`/users/${other}`);
    const showQr = page.getByRole('button', { name: 'Show address QR code' });
    await page.getByRole('button', { name: 'Copy address' }).click();
    await expect(page.getByText('Address copied')).toBeVisible();
    expect(await page.evaluate(() => sessionStorage.getItem('copied-address'))).toBe(other);
    await page.evaluate(() => sessionStorage.removeItem('copied-address'));
    await showQr.click();
    const dialog = page.getByRole('dialog', { name: 'Wallet address' });
    const qr = dialog.getByTestId('qr-code');
    await expect(qr).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Copy address' })).toHaveText(other);
    await dialog.getByRole('button', { name: 'Copy address' }).click();
    await expect(dialog.getByText('Address copied')).toBeVisible();
    expect(await page.evaluate(() => sessionStorage.getItem('copied-address'))).toBe(other);
    const pattern = await qr.locator('path').getAttribute('d');
    await page.keyboard.press('Escape');
    await expect(showQr).toBeFocused();
    if (width > 1000) {
      const menu = page.getByRole('button', { name: 'Account menu' });
      await expect(menu).toHaveCount(1);
      await expect(menu).toContainText('connected-test.chain');
      await menu.click();
      await expect(page.getByRole('menu').getByText('Balance')).toBeVisible();
      await expect(page.getByRole('menuitem', { name: 'Disconnect' })).toBeVisible();
      await page.getByRole('menuitem', { name: 'View profile' }).click();
      await expect(page).toHaveURL(new RegExp(`/users/${account}$`));
      await showQr.click();
      await expect(dialog.getByRole('button', { name: 'Copy address' })).toHaveText(account);
      await expect(qr).toBeVisible();
      expect(await qr.locator('path').getAttribute('d')).not.toBe(pattern);
    }
  });

  test(`follow a fund's hashtag to public posts and chat at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 864 });
    const token = {
      name: 'WORD-CRAFT',
      symbol: 'WORD-CRAFT',
      sale_address: 'ct_wS3iFu3UkvprrkreRdjJJ8RrK9tLou5LeBBSbiPbmf6g51gvt',
      address: 'ct_1PnNLieJHnXKX3MShkSAMX9gcNgYEhxzqYqpQcqgFp75sWNWX',
      holders_count: 315,
      dao_balance: '9306640000000000000000',
      decimals: 18,
      network_id: 'ae_mainnet',
    };
    await page.route('**/api/tokens?*', (route) => route.fulfill({
      json: { items: [token], meta: { currentPage: 1, totalPages: 1 } },
    }));
    await page.route(`**/api/tokens/${token.name}`, (route) => route.fulfill({ json: token }));
    await page.route(`**/api/tokens/${token.sale_address}`, (route) => route.fulfill({ json: token }));
    await page.goto('/trends/daos');
    const posts = page.getByRole('link', { name: 'Posts · #WORD-CRAFT' });
    const chat = page.getByRole('link', { name: '#WORD-CRAFT chat' });
    await expect(chat).toHaveAttribute('href', '/trends/tokens/WORD-CRAFT?tab=chat');
    await posts.click();
    const tabs = page.locator('.community-tabs');
    await expect(tabs.getByRole('button', { name: 'Posts' })).toHaveAttribute('aria-pressed', 'true');
    await page.goBack();
    await page.locator('.fund-community .fund-enter').click();
    await expect(posts).toHaveAttribute('href', '/trends/tokens/WORD-CRAFT');
    await chat.click();
    await expect(tabs.getByRole('button', { name: 'Chat' })).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('heading', { name: '#WORD-CRAFT chat' })).toBeVisible();
    await tabs.getByRole('button', { name: 'Posts' }).click();
    await expect(page).toHaveURL(/\/trends\/tokens\/WORD-CRAFT$/);
  });
});
