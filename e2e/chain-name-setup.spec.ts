import { expect, test, type Page } from '@playwright/test';

test.use({ baseURL: process.env.PLAYWRIGHT_BASE_URL || 'http://localhost:5173' });

const account = 'ak_gAWT7XdGs2wtyCMPJe1K1SneofRFeDGf6Sp5ueftdev36XwHH';

async function restore(page: Page) {
  await page.addInitScript((address) => {
    if (sessionStorage.getItem('seeded')) return;
    sessionStorage.setItem('seeded', '1');
    localStorage.setItem('sh:welcome:v1', '1');
    localStorage.setItem('account:activeAccount', JSON.stringify(address));
    localStorage.setItem(`sh:chain-name-step-dismissed:${address}`, '1');
  }, account);
  await page.route(`**/api/accounts/${account}*`, (route) => route.fulfill({
    json: { address: account, chain_name: null },
  }));
  await page.route('**/api/accounts/chain-names**', (route) => route.fulfill({
    json: { [account]: null },
  }));
  await page.route('**/api/profile/*/chain-name-claim', (route) => route.fulfill({
    json: { status: 'not_started', name: null },
  }));
  await page.route('**/api/profile/chain-name/sponsorship/*', (route) => route.fulfill({
    json: { sponsorable: true },
  }));
}

[320, 1501].forEach((width) => {
  test(`required name setup survives dismissal and reload at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 820 });
    await restore(page);
    await page.goto('/');
    const dialog = page.locator('[data-wallet-access]');
    const banner = dialog.locator('.wa-banner').getByRole('heading', { name: 'Wallet connected' });
    await expect(dialog.getByText('Get your free .chain name')).toBeVisible();
    await expect(dialog.getByText(/register a shorter .chain name later/)).toBeVisible();
    await expect(dialog.getByRole('button', { name: /later|skip|close/i })).toHaveCount(0);
    await expect(banner).toBeVisible();
    const fits = await banner.evaluate(async (title) => {
      await document.fonts.ready;
      const text = document.createRange();
      text.selectNodeContents(title);
      const bounds = title.parentElement!.getBoundingClientRect();
      const line = text.getBoundingClientRect();
      return text.getClientRects().length === 1
        && line.left >= bounds.left && line.right <= bounds.right;
    });
    expect(fits).toBe(true);
    await page.keyboard.press('Escape');
    await page.mouse.click(2, 3);
    await expect(dialog).toBeVisible();
    await expect.poll(() => page.evaluate(
      () => localStorage.getItem('wallet:pendingNameSetup'),
    )).toBe(JSON.stringify(account));
    await page.reload();
    await expect(dialog.getByLabel('Name', { exact: true })).toBeEditable();
    await dialog.getByRole('button', { name: 'Disconnect' }).click();
    await expect(dialog).toHaveCount(0);
    expect(await page.evaluate(() => localStorage.getItem('account:activeAccount')))
      .not.toBe(JSON.stringify(account));
    await page.reload();
    await expect(page.getByRole('button', { name: /connect wallet/i }).first()).toBeVisible();
    await expect(dialog).toHaveCount(0);
  });
});
