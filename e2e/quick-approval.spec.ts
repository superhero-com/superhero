import { expect, test } from '@playwright/test';
import { AccountMnemonicFactory, buildTxHash } from '@aeternity/aepp-sdk';
import { forceStandalone } from './helpers/display-mode';
import { createVault } from '../src/features/wallet/vault-record';
import { kekFromPassphrase } from '../src/features/wallet/factors';

test.use({
  viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, baseURL: process.env.PLAYWRIGHT_BASE_URL || 'http://localhost:5173', serviceWorkers: 'block',
});

test('approve once, send again below the cap, then review the next spend', async ({ page, baseURL }) => {
  await forceStandalone(page);
  const phrase = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
  const { address } = new AccountMnemonicFactory(phrase).initializeSync(0);
  const recipient = 'ak_11111111111111111111111111111111273Yts';
  const passphrase = 'temporary test wallet';
  const kdf = {
    alg: 'argon2id', salt: btoa('test wallet salt'), m: 256, t: 1, p: 1,
  } as const;
  const record = await createVault(phrase, {
    id: 'test',
    type: 'passphrase',
    label: 'Test',
    createdAt: 0,
    kek: await kekFromPassphrase(passphrase, kdf),
    kdf,
  }, 1);

  // All network responses, including the node and broadcast, stay in this test.
  let sent = 0;
  await page.route('**/*', (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    const ok = (json: unknown) => route.fulfill({ json });
    if (path.endsWith('/v3/status')) {
      return ok({
        network_id: 'ae_mainnet',
        node_version: '7.3.0',
        top_block_height: 1000,
        protocols: [{ version: 6, effective_at_height: 0 }],
      });
    }
    if (path.endsWith('/next-nonce')) return ok({ next_nonce: sent + 1 });
    if (path.includes('/v3/accounts/')) {
      return ok({
        id: path.split('/').pop(), balance: '10000000000000000000', nonce: sent, kind: 'basic', payable: true,
      });
    }
    if (path.endsWith('/v3/key-blocks/current/height')) return ok({ height: 1000 });
    if (path.endsWith('/v3/transactions') && request.method() === 'POST') {
      sent += 1;
      return ok({ tx_hash: buildTxHash(request.postDataJSON().tx) });
    }
    if (path.endsWith('/v3/recent-gas-prices')) return ok([{ min_gas_price: 1000000000, utilization: 1 }]);
    if (path.endsWith('/v3/protocol-parameters') || path.endsWith('/v3/node-settings')
      || path.endsWith('/v3/hyperchain/contracts')) return route.fulfill({ status: 404 });
    if (path.startsWith('/api/accounts/')) return ok({ address, chain_name: 'test-wallet.chain' });
    if (url.origin === baseURL && request.method() === 'GET'
        && !['fetch', 'xhr'].includes(request.resourceType())) return route.continue();
    return route.abort();
  });

  await page.goto('/home');
  await page.evaluate(async (fixture) => {
    const { owner, vault } = fixture;
    localStorage.setItem('sh:welcome:v1', '1');
    localStorage.setItem('wallet:chainNames:checkedAt', JSON.stringify({ [owner]: Date.now() }));
    localStorage.setItem('account:activeAccount', JSON.stringify(owner));
    localStorage.setItem('wallet:chainNames', JSON.stringify({ [owner]: 'test-wallet.chain' }));
    localStorage.setItem('wallet.inlineManifest', JSON.stringify({
      accounts: [{ index: 0, address: owner, label: 'Test' }], activeAddress: owner,
    }));
    await new Promise<void>((resolve, reject) => {
      const req = indexedDB.open('superhero-wallet', 1);
      req.onupgradeneeded = () => req.result.createObjectStore('vault');
      req.onerror = reject;
      req.onsuccess = () => {
        const tx = req.result.transaction('vault', 'readwrite');
        tx.onabort = reject;
        tx.oncomplete = () => { req.result.close(); resolve(); };
        tx.objectStore('vault').put(vault, 'vault');
      };
    });
  }, { owner: address, vault: record });

  await page.goto(`/users/${address}`);
  const more = async () => {
    await page.getByRole('button', { name: 'More options', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Settings', exact: true }).click();
  };
  await more();
  await page.getByRole('switch', { name: 'Quick approvals' }).click();
  await page.getByLabel('Auto-approve below').fill('0.5');
  if (process.env.SNAP_DIR) await page.screenshot({ path: `${process.env.SNAP_DIR}/settings.png` });
  await page.getByRole('button', { name: 'Save changes' }).click();
  const send = async (amount: string) => {
    await page.getByTestId('profile-send-button').click();
    await page.getByLabel('Recipient').fill(recipient);
    await page.getByLabel(/Amount \(AE\)/).fill(amount);
    await page.getByTestId('send-submit').click();
  };
  const prompt = page.getByRole('dialog', { name: 'Confirm this transaction' });
  await send('0.2');
  await prompt.getByRole('checkbox', { name: /Quick approvals/ }).check();
  if (process.env.SNAP_DIR) await page.screenshot({ path: `${process.env.SNAP_DIR}/grant.png` });
  await prompt.getByLabel('Passphrase').fill(passphrase);
  await prompt.getByRole('button', { name: /Sign & start/ }).click();
  await expect.poll(() => sent).toBe(1);
  await page.keyboard.press('Escape');
  await send('0.2');
  await expect.poll(() => sent).toBe(2);
  await expect(prompt).toHaveCount(0);
  await page.keyboard.press('Escape');
  await send('0.1');
  await expect(prompt).toBeVisible();
  await expect(prompt.getByRole('checkbox')).toHaveCount(0);
  expect(sent).toBe(2);
  await prompt.getByRole('button', { name: 'Cancel' }).click();
  await page.getByRole('button', { name: 'Cancel' }).click();
  await more();
  const stop = page.getByRole('button', { name: 'Stop now' });
  await expect(stop).toBeVisible();
  await stop.click();
  await expect(stop).toHaveCount(0);
  await page.getByRole('button', { name: 'Save changes' }).click();
  await send('0.01');
  await expect(prompt.getByRole('checkbox')).not.toBeChecked();
  await expect(prompt).toContainText('0.5 AE');
  expect(sent).toBe(2);
});
