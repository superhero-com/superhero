import {
  test, expect, devices, type Page,
} from '@playwright/test';
import { forceStandalone } from './helpers/display-mode';

/**
 * One menu for every page, and several accounts on one device wallet.
 *
 * Drives the real flow: onboard a device wallet, add a second account from the
 * same recovery phrase (one unlock, under its own prompt), switch between them
 * from the sidebar's account menu and from the mobile menu, and read the
 * recovery phrase back. Nothing is signed or broadcast.
 *
 * Set SNAP_DIR=<dir> to also write PNGs there.
 */

const { SNAP_DIR } = process.env;
const PASSPHRASE = 'correct horse battery staple extra';

// eslint-disable-next-line @typescript-eslint/no-unused-vars
const { defaultBrowserType, ...IPHONE } = devices['iPhone 13'];

async function snap(page: Page, name: string) {
  if (!SNAP_DIR) return;
  // Let menus and sheets finish their open animation.
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${SNAP_DIR}/${name}.png` });
}

/** Real onboarding, create path. Returns the words and the address. */
async function onboardInlineWallet(page: Page) {
  await page.goto('/');
  await page.getByRole('button', { name: /connect wallet/i })
    .filter({ visible: true }).first().click();
  await page.getByRole('button', { name: /^Create a wallet/ }).click();
  await page.getByText('Write down your recovery phrase').waitFor({ state: 'visible' });

  const tiles = await page.locator('div.grid.grid-cols-3 > div').allInnerTexts();
  const words = tiles.map((t) => t.replace(/^\s*\d+\s*/, '').trim());
  await page.getByRole('button', { name: "I've written them down" }).click();
  await page.getByText('Confirm your backup').waitFor({ state: 'visible' });
  for (let n = 0; n < 2; n += 1) {
    // eslint-disable-next-line no-await-in-loop
    const label = await page.locator(`label[for="vw${n}"]`).innerText();
    const idx = Number(label.match(/\d+/)?.[0]) - 1;
    // eslint-disable-next-line no-await-in-loop
    await page.locator(`#vw${n}`).fill(words[idx]);
  }
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByText('Set a passphrase').waitFor({ state: 'visible' });
  await page.locator('input[type="password"]').nth(0).fill(PASSPHRASE);
  await page.locator('input[type="password"]').nth(1).fill(PASSPHRASE);
  await page.getByRole('button', { name: 'Create wallet' }).click();
  await page.getByText('Unlock with this device').waitFor({ state: 'visible', timeout: 60_000 });
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByText('Save your recovery code').waitFor({ state: 'visible' });
  await page.locator('#recovery-saved').check();
  await page.getByRole('button', { name: 'Finish setup' }).click();
  await page.getByText('Wallet ready').waitFor({ state: 'visible' });
  const address = (await page.locator('p.font-mono.text-emerald-400').innerText()).trim();
  await page.getByRole('button', { name: 'Open wallet' }).click();
  await page.evaluate((activeAccount) => {
    window.localStorage.setItem('onboarding:skip', 'true');
    window.localStorage.setItem('account:activeAccount', JSON.stringify(activeAccount));
  }, address);
  return { words, address };
}

/** Approve the in-page unlock prompt with the passphrase. */
async function approve(page: Page, heading: string, submit: string) {
  const prompt = page.locator('[role="dialog"]').filter({ hasText: heading });
  await expect(prompt).toBeVisible({ timeout: 30_000 });
  await prompt.locator('#wallet-unlock-secret').fill(PASSPHRASE);
  await prompt.getByRole('button', { name: submit }).click();
  await expect(prompt).toBeHidden({ timeout: 60_000 });
}

const activeAccount = (page: Page) => page.evaluate(
  () => JSON.parse(window.localStorage.getItem('account:activeAccount') || 'null'),
);

test.describe('unified menu and accounts @ desktop', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test('sidebar order, gift next to search, add / switch / export accounts', async ({ page }) => {
    test.setTimeout(240_000);
    await forceStandalone(page);
    const { words, address: first } = await onboardInlineWallet(page);
    await page.goto('/');

    const sidebar = page.getByRole('navigation', { name: 'Main' });
    await expect(sidebar.getByRole('link')).toHaveText([
      'Home', 'Explore', 'Shorts', 'Chat',
      'Articles', 'DeFi', 'DAO', 'Governance', 'Get AE', 'Earn Rewards',
    ]);
    await expect(page.locator('#right-rail-root').getByRole('link', { name: 'Earn Rewards' })).toBeVisible();
    // No balance in the account control or its menu.
    await page.getByRole('button', { name: 'Account menu' }).click();
    await expect(page.getByRole('menu')).not.toContainText(/balance/i);
    await snap(page, 'desktop-account-menu');

    await page.getByRole('menuitem', { name: 'Add an account' }).click();
    await page.getByRole('button', { name: 'Add account' }).click();
    await approve(page, 'Add an account', 'Approve & add');
    await expect.poll(() => activeAccount(page)).not.toBe(first);
    const second = await activeAccount(page);
    expect(second).toMatch(/^ak_/);

    await page.getByRole('button', { name: 'Account menu' }).click();
    await expect(page.getByText('Switch to')).toBeVisible();
    await snap(page, 'desktop-account-menu-two');
    await page.getByRole('menuitem').filter({ hasText: 'Account 1' }).click();
    await expect.poll(() => activeAccount(page)).toBe(first);

    await page.getByRole('button', { name: 'Account menu' }).click();
    await page.getByRole('menuitem', { name: 'Accounts' }).click();
    await expect(page.getByRole('list', { name: 'Accounts' }).getByRole('listitem')).toHaveCount(2);
    await snap(page, 'desktop-accounts');
    await page.getByRole('button', { name: 'Export recovery phrase' }).click();
    await page.getByRole('button', { name: 'Show phrase' }).click();
    await approve(page, 'Show your recovery phrase', 'Approve & show');
    const shown = await page.getByRole('list', { name: 'Recovery phrase' }).getByRole('listitem').allInnerTexts();
    expect(shown.map((t) => t.replace(/^\s*\d+\s*/, '').trim())).toEqual(words);
    await page.getByRole('button', { name: 'Hide phrase' }).click();
    await page.getByRole('button', { name: 'Back' }).click();

    // Log out of one account: it leaves this device, the other one takes over.
    await page.getByRole('button', { name: /^Log out of / }).click();
    await page.getByRole('button', { name: 'Remove from this device' }).click();
    await expect.poll(() => activeAccount(page)).toBe(second);
  });
});

test.describe('unified menu and accounts @ mobile', () => {
  test.use(IPHONE);

  test('☰ menu lists every page and switches accounts; the tab bar keeps the tabs', async ({ page }) => {
    test.setTimeout(240_000);
    await forceStandalone(page);
    const { address: first } = await onboardInlineWallet(page);
    await page.goto('/');

    const tabs = page.getByRole('navigation', { name: 'Mobile navigation' });
    await expect(tabs.getByRole('link')).toHaveText(['Home', 'Explore', 'Shorts', 'Chat', 'Profile']);
    await expect(page.getByRole('button', { name: 'More options' })).toHaveCount(0);
    await snap(page, 'mobile-closed');

    await page.getByRole('button', { name: 'Open menu' }).click();
    const menu = page.getByRole('navigation', { name: 'Menu' });
    await expect(menu.getByRole('link')).toHaveText([
      'Home', 'Explore', 'Shorts', 'Chat',
      'Articles', 'DeFi', 'DAO', 'Governance', 'Get AE', 'Earn Rewards',
    ]);
    await expect(page.getByRole('dialog').getByText('Language')).toBeVisible();
    await snap(page, 'mobile-menu');

    await page.getByRole('dialog').getByRole('button', { name: 'Accounts' }).click();
    await page.getByRole('button', { name: 'Add an account' }).click();
    await page.getByRole('button', { name: 'Add account' }).click();
    await approve(page, 'Add an account', 'Approve & add');
    await expect.poll(() => activeAccount(page)).not.toBe(first);

    await page.getByRole('button', { name: 'Open menu' }).click();
    await snap(page, 'mobile-menu-two');
    await page.getByRole('button', { name: 'Switch to Account 1' }).click();
    await expect.poll(() => activeAccount(page)).toBe(first);

    // A menu page lights its row, and no tab.
    await page.getByRole('button', { name: 'Open menu' }).click();
    await page.getByRole('navigation', { name: 'Menu' }).getByRole('link', { name: 'Governance' }).click();
    await expect(page).toHaveURL(/\/voting/);
    await expect(tabs.locator('[aria-current="page"]')).toHaveCount(0);
    await page.getByRole('button', { name: 'Open menu' }).click();
    await expect(page.getByRole('navigation', { name: 'Menu' }).getByRole('link', { name: 'Governance' }))
      .toHaveAttribute('aria-current', 'page');
    await snap(page, 'mobile-menu-governance');
  });
});
