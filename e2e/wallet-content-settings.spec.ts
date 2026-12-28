import { expect, test } from '@playwright/test';

test.use({ baseURL: process.env.PLAYWRIGHT_BASE_URL || 'http://localhost:5173' });

const account = 'ak_gAWT7XdGs2wtyCMPJe1K1SneofRFeDGf6Sp5ueftdev36XwHH';

[390, 1280].forEach((width) => {
  test(`wallet content is managed in More → Settings at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 812 });
    await page.addInitScript((address) => {
      localStorage.setItem('sh:welcome:v1', '1');
      localStorage.setItem('account:activeAccount', JSON.stringify(address));
      localStorage.setItem('wallet:chainNames', JSON.stringify({ [address]: 'connected-test.chain' }));
    }, account);
    await page.route(`**/api/accounts/${account}*`, (route) => route.fulfill({
      json: { address: account, chain_name: 'connected-test.chain' },
    }));
    let verified = false;
    let enabled = false;
    await page.route('**/api/profile-media/config', (route) => route.fulfill({ json: { enabled: false } }));
    await page.route('**/api/profile-media/auth/viewer/settings', (route) => {
      const { address, showNsfw } = route.request().postDataJSON();
      if (!verified || address !== account) return route.fulfill({ json: { signedIn: false } });
      if (typeof showNsfw === 'boolean') enabled = showNsfw;
      return route.fulfill({
        json: {
          address, showNsfw: enabled, token: 'a'.repeat(64), expiresAt: Date.now() + 3600000,
        },
      });
    });
    const mobile = width === 390;
    const openSettings = async () => {
      await page.getByRole('button', { name: mobile ? 'More options' : 'More', exact: true }).click();
      await page.getByRole(mobile ? 'menuitem' : 'button', { name: 'Settings', exact: true }).click();
    };
    await page.goto('/home');
    await openSettings();
    const dialog = page.getByRole('dialog', { name: 'Settings' });
    const wallet = dialog.getByRole('region', { name: 'Wallet settings' });
    const toggle = wallet.getByRole('switch', { name: 'Show NSFW content' });
    await expect(wallet.getByText(/Applies to images and Shorts/)).toBeVisible();
    await expect(toggle).toHaveCount(0);
    await wallet.getByRole('button', { name: 'Verify wallet to load settings' }).click();
    await expect(wallet.getByRole('alert')).toContainText('Verify your wallet and try again');
    verified = true;
    await page.reload();
    await openSettings();
    await expect(toggle).not.toBeChecked();
    await toggle.click();
    await expect(toggle).toBeChecked();
    await dialog.getByRole('button', { name: 'Reset' }).click();
    await dialog.getByRole('button', { name: 'Save changes' }).click();
    await expect(dialog).toHaveCount(0);
    await page.reload();
    await openSettings();
    await expect(toggle).toBeChecked();
    await toggle.click();
    await expect(toggle).not.toBeChecked();
  });
});
