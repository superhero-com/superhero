import {
  expect, test, type BrowserContext, type Page,
} from '@playwright/test';
import { AccountMemory, encode, Encoding } from '@aeternity/aepp-sdk';
import {
  decodeTradeCall, mockMarket, origin, sale, units,
} from './helpers/fake-trade-market';

const fixture = `${origin}/e2e/helpers/token-trade-recovery.html`;
const { address: primaryAccount } = new AccountMemory(
  encode(new Uint8Array(32).fill(7), Encoding.AccountSecretKey),
);
const marketKey = (saleAddress = sale) => (
  `trade:submission:v1:${JSON.stringify(['ae_uat', primaryAccount, saleAddress])}`
);

test.use({ serviceWorkers: 'block' });

const status = (page: Page) => page.getByTestId('notification');
const pay = (page: Page) => page.getByRole('textbox', { name: 'You pay' });
const receive = (page: Page) => page.getByRole('textbox', { name: 'You receive Estimated' });
const sign = (page: Page) => page.getByRole('button', { name: 'Sign', exact: true });
const clickBuy = (page: Page) => page.getByRole('button', { name: 'Buy #EXAMPLE' }).click();
const clickSell = (page: Page) => page.getByRole('button', { name: 'Sell #EXAMPLE' }).click();
const closeCard = (page: Page) => page.getByRole('button', { name: 'Cancel', exact: true }).click();
const openCard = (page: Page) => page.getByRole('button', { name: 'Reopen trade card' }).click();
const disableWebLocks = (context: BrowserContext) => (
  context.addInitScript(() => Object.defineProperty(navigator, 'locks', { value: undefined }))
);
// Trades still holding their market: a settled record keeps only its outcome for other tabs.
const journalCount = (page: Page) => page.evaluate(() => (
  Object.entries(localStorage).filter(([key, record]) => (
    key.startsWith('trade:submission:v1:') && !JSON.parse(record).settlement
  )).length
));
const calledFunctions = (chain: Awaited<ReturnType<typeof mockMarket>>['chain']) => (
  chain.broadcasts.map(({ call }) => decodeTradeCall(call).functionName)
);
const isBroadcast = (request: { method: () => string; url: () => string }) => (
  request.method() === 'POST' && request.url().endsWith('/v3/transactions')
);
const heldMarkets = (page: Page) => page.evaluate(async () => (
  (await navigator.locks.query()).held?.map(({ name }) => name) ?? []
));

async function open(page: Page) {
  await page.goto(fixture);
  await expect(page.getByTestId('token-balance')).toHaveText('100');
}

(['Web Locks', 'IndexedDB'] as const).forEach((locks) => {
  test(`reserves the same market across two tabs using ${locks}`, async ({ page, context }) => {
    if (locks === 'IndexedDB') await disableWebLocks(context);
    const { chain } = await mockMarket(context);
    const other = await context.newPage();
    await Promise.all([open(page), open(other)]);
    await Promise.all([receive(page).fill('1'), receive(other).fill('2')]);
    await clickBuy(page);
    await expect(sign(page)).toBeVisible();
    await clickBuy(other);
    await expect(other.getByRole('alert')).toContainText(/already in progress|another tab/i);
    await expect(sign(other)).toBeHidden();

    await sign(page).click();
    await expect(status(page)).toHaveText('confirmed buy_token');
    await expect.poll(() => chain.broadcasts.length).toBe(1);
    await expect(other.getByTestId('token-balance')).toHaveText('101');
    await expect(receive(other)).toHaveValue('2');
    await expect(status(other)).toHaveText('idle');
  });
});

test('a delayed signature cannot broadcast after a second tab acquires its expired reservation', async ({ page, context }) => {
  await disableWebLocks(context);
  const { chain } = await mockMarket(context);
  const other = await context.newPage();
  await Promise.all([open(page), open(other)]);
  await Promise.all([receive(page).fill('1'), receive(other).fill('2')]);
  await clickBuy(page);
  await expect(sign(page)).toBeVisible();
  await other.clock.setFixedTime(new Date(Date.now() + 180_000));
  await clickBuy(other);
  await expect(sign(other)).toBeVisible();

  await sign(page).click();
  await expect(page.getByRole('alert')).toContainText('no longer reserved');
  expect(chain.broadcasts).toHaveLength(0);
  await expect.poll(() => journalCount(page)).toBe(0);
  await sign(other).click();
  await expect(status(other)).toHaveText('confirmed buy_token');
  expect(chain.broadcasts).toHaveLength(1);
});

test('concurrent sells cannot both increase the existing allowance', async ({ page, context }) => {
  await disableWebLocks(context);
  const { chain } = await mockMarket(context, units);
  const other = await context.newPage();
  await Promise.all([open(page), open(other)]);
  await Promise.all([page, other].map(async (tab) => {
    await tab.getByRole('button', { name: 'Sell', exact: true }).click();
    await pay(tab).fill('2');
  }));
  await clickSell(page);
  await expect(sign(page)).toBeVisible();
  await clickSell(other);
  await expect(other.getByRole('alert')).toContainText(/already in progress|another tab/i);
  await expect(sign(other)).toBeHidden();

  await sign(page).click();
  await expect.poll(() => chain.broadcasts.length).toBe(1);
  expect(decodeTradeCall(chain.broadcasts[0].call)).toMatchObject({
    functionName: 'change_allowance', args: [expect.any(String), units],
  });
  await sign(page).click();
  await expect(status(page)).toHaveText('confirmed sell_token');
  expect(chain.broadcasts.map(({ call }) => decodeTradeCall(call).functionName)).toEqual(['change_allowance', 'sell']);
});

test('recovers in a second tab and refreshes an owning tab that lost its receipt', async ({ page, context }) => {
  const { chain, receiptBlocked } = await mockMarket(context);
  receiptBlocked.add(page);
  chain.settings.autoMine = false;
  const other = await context.newPage();
  await Promise.all([open(page), open(other)]);
  await receive(page).fill('1');
  await clickBuy(page);
  await sign(page).click();
  await expect.poll(() => chain.broadcasts.length).toBe(1);
  await expect.poll(() => journalCount(other)).toBe(1);
  chain.mine(chain.broadcasts[0].hash);
  await expect(status(page)).toHaveText('pending buy_token');
  await receive(page).fill('2');
  await expect.poll(() => journalCount(other), { timeout: 12_000 }).toBe(0);
  await expect(other.getByTestId('token-balance')).toHaveText('101');
  await expect(status(other)).toHaveText('idle');
  await expect(status(page)).toHaveText('confirmed buy_token');
  await expect(page.getByTestId('token-balance')).toHaveText('101');
  await expect(receive(page)).toHaveValue('2');
});

test('reconciles a journal after both pages reload without claiming the old banner', async ({ page, context }) => {
  const { chain } = await mockMarket(context);
  chain.settings.autoMine = false;
  chain.settings.lostAcks = 1;
  await open(page);
  await receive(page).fill('1');
  await clickBuy(page);
  await sign(page).click();
  await expect(status(page)).toHaveText('pending buy_token');
  await page.reload();
  const other = await context.newPage();
  await open(other);
  await expect.poll(() => journalCount(page)).toBe(1);
  chain.mine(chain.broadcasts[0].hash);
  await expect.poll(() => journalCount(page), { timeout: 12_000 }).toBe(0);
  await expect(page.getByTestId('token-balance')).toHaveText('101');
  await expect(other.getByTestId('token-balance')).toHaveText('101');
  await expect(status(page)).toHaveText('idle');
  await expect(status(other)).toHaveText('idle');
});

test('a closed trade card cancels signing, and a sell closed during its approval keeps only the allowance', async ({ page, context }) => {
  const { chain } = await mockMarket(context);
  chain.settings.autoMine = false;
  await open(page);
  await receive(page).fill('1');
  await clickBuy(page);
  await expect(sign(page)).toBeVisible();
  await closeCard(page);
  await expect(status(page)).toHaveText('idle');
  await sign(page).click();
  await openCard(page);

  await page.getByRole('button', { name: 'Sell', exact: true }).click();
  await pay(page).fill('1');
  await clickSell(page);
  await sign(page).click();
  await expect.poll(() => chain.broadcasts.length).toBe(1);
  await closeCard(page);
  chain.mine(chain.broadcasts[0].hash);
  await expect(status(page)).toHaveText('confirmed approve_allowance sellCancelled');
  await expect(sign(page)).toBeHidden();
  expect(chain.broadcasts.map(({ call }) => decodeTradeCall(call).functionName)).toEqual(['create_allowance']);

  await openCard(page);
  await page.getByRole('button', { name: 'Sell', exact: true }).click();
  await pay(page).fill('1');
  await clickSell(page);
  await sign(page).click();
  await expect.poll(() => chain.broadcasts.length).toBe(2);
  chain.mine(chain.broadcasts[1].hash);
  await expect(status(page)).toHaveText('confirmed sell_token');
  expect(chain.broadcasts.map(({ call }) => decodeTradeCall(call).functionName)).toEqual(['create_allowance', 'sell']);
});

test('a recovered trade does not replace a swap or interrupt its confirmation poll', async ({ page, context }) => {
  const { chain, settleSwap } = await mockMarket(context);
  chain.settings.lostAcks = 1;
  chain.settings.autoMine = false;
  await open(page);
  await receive(page).fill('1');
  await clickBuy(page);
  await sign(page).click();
  await expect(status(page)).toHaveText('pending buy_token');
  await page.getByRole('button', { name: 'Start swap notification' }).click();
  await expect(status(page)).toHaveText('pending swap_token');
  chain.mine(chain.broadcasts[0].hash);
  await expect.poll(() => journalCount(page), { timeout: 12_000 }).toBe(0);
  await expect(page.getByTestId('swap-confirmations')).toHaveText('0');
  settleSwap();
  await expect(page.getByTestId('swap-confirmations')).toHaveText('1', { timeout: 12_000 });
  await expect(page.getByTestId('swap-replaced')).toHaveText('0');
});

test('wallet switching keeps the original wallet’s recovery silent', async ({ page, context }) => {
  const { chain } = await mockMarket(context);
  chain.settings.lostAcks = 1;
  chain.settings.autoMine = false;
  await open(page);
  const account = await page.getByTestId('active-account').textContent();
  await receive(page).fill('1');
  await clickBuy(page);
  await sign(page).click();
  await expect(status(page)).toHaveText('pending buy_token');
  await page.getByRole('button', { name: 'Switch wallet' }).click();
  await expect(page.getByTestId('active-account')).not.toHaveText(account!);
  chain.mine(chain.broadcasts[0].hash);
  await expect.poll(() => journalCount(page), { timeout: 12_000 }).toBe(0);
  await expect(status(page)).toHaveText('idle');
});

test('a broadcast that never answers ends at its deadline, and another tab settles it', async ({ page, context }) => {
  test.setTimeout(60_000);
  const { chain, receiptBlocked, unanswered } = await mockMarket(context);
  unanswered.broadcasts = true;
  receiptBlocked.add(page);
  const other = await context.newPage();
  await Promise.all([open(page), open(other)]);
  await receive(page).fill('1');
  await clickBuy(page);
  const posted = page.waitForRequest(isBroadcast);
  const failed = page.waitForEvent('requestfailed', { predicate: isBroadcast, timeout: 30_000 });
  await sign(page).click();
  await posted;
  const sentAt = Date.now();
  await expect.poll(() => chain.broadcasts.length).toBe(1);
  await expect(status(page)).toHaveText('pending buy_token');
  // Mined at once, but the submitting tab still holds the market while its broadcast is open.
  await other.waitForTimeout(6_000);
  expect(await heldMarkets(other)).toEqual([marketKey()]);
  expect(await journalCount(other)).toBe(1);

  await failed;
  expect(Date.now() - sentAt).toBeGreaterThan(14_000);
  await expect.poll(() => journalCount(other), { timeout: 12_000 }).toBe(0);
  await expect(other.getByTestId('token-balance')).toHaveText('101');
  expect(chain.broadcasts).toHaveLength(1);
  await expect(status(page)).toHaveText('confirmed buy_token');
});

test('a market whose node reads stall does not hold up settling another market', async ({ page, context }) => {
  test.setTimeout(60_000);
  const { unanswered } = await mockMarket(context);
  const stalledSale = encode(new Uint8Array(32).fill(3), Encoding.ContractAddress);
  const stalledHash = encode(new Uint8Array(32).fill(6), Encoding.TxHash);
  unanswered.hashes.add(stalledHash);
  await context.addInitScript(([key, record]) => localStorage.setItem(key, record), [
    marketKey(stalledSale),
    JSON.stringify({
      networkId: 'ae_uat',
      account: primaryAccount,
      saleAddress: stalledSale,
      contractAddress: stalledSale,
      hash: stalledHash,
      nonce: 1,
      ttl: 1000,
      step: 'buy',
    }),
  ]);
  await open(page);
  await receive(page).fill('1');
  await clickBuy(page);
  await sign(page).click();
  await expect(status(page)).toHaveText('confirmed buy_token', { timeout: 20_000 });
  await expect(page.getByTestId('token-balance')).toHaveText('101');
  const stalled = await page.evaluate((key) => localStorage.getItem(key), marketKey(stalledSale));
  expect(stalled).not.toBeNull();
});

test('a sell goes ahead once another tab settles its approval', async ({ page, context }) => {
  const { chain, receiptBlocked } = await mockMarket(context);
  chain.settings.autoMine = false;
  receiptBlocked.add(page);
  const other = await context.newPage();
  await Promise.all([open(page), open(other)]);
  await page.getByRole('button', { name: 'Sell', exact: true }).click();
  await pay(page).fill('2');
  await clickSell(page);
  await sign(page).click();
  await expect.poll(() => chain.broadcasts.length).toBe(1);
  await expect(sign(page)).toBeHidden();

  chain.mine(chain.broadcasts[0].hash);
  await expect.poll(() => journalCount(other), { timeout: 12_000 }).toBe(0);
  await expect(sign(page)).toBeVisible();
  receiptBlocked.delete(page);
  await sign(page).click();
  await expect.poll(() => chain.broadcasts.length).toBe(2);
  chain.mine(chain.broadcasts[1].hash);
  await expect(status(page)).toHaveText('confirmed sell_token', { timeout: 12_000 });
  expect(calledFunctions(chain)).toEqual(['create_allowance', 'sell']);
});

test('a sell goes ahead once an approval whose broadcast response was lost confirms', async ({ page, context }) => {
  const { chain } = await mockMarket(context);
  chain.settings.lostAcks = 1;
  await open(page);
  await page.getByRole('button', { name: 'Sell', exact: true }).click();
  await pay(page).fill('2');
  await clickSell(page);
  await sign(page).click();
  await expect.poll(() => chain.broadcasts.length).toBe(1);
  await expect(sign(page)).toBeVisible({ timeout: 12_000 });
  await sign(page).click();
  await expect(status(page)).toHaveText('confirmed sell_token', { timeout: 12_000 });
  expect(calledFunctions(chain)).toEqual(['create_allowance', 'sell']);
});

test('a sell stops and asks again when another tab takes the market after its approval', async ({ page, context }) => {
  const { chain } = await mockMarket(context);
  chain.settings.autoMine = false;
  const other = await context.newPage();
  await Promise.all([open(page), open(other)]);
  await page.getByRole('button', { name: 'Sell', exact: true }).click();
  await pay(page).fill('2');
  await clickSell(page);
  await sign(page).click();
  await expect.poll(() => chain.broadcasts.length).toBe(1);

  // The other tab settles the approval by hand, then queues for the market behind this tab.
  await other.evaluate((key) => new Promise<void>((held) => {
    navigator.locks.request(key, () => new Promise<void>((release) => {
      Object.assign(window, { releaseSettlement: release });
      held();
    }));
  }), marketKey());
  chain.mine(chain.broadcasts[0].hash);
  await other.evaluate((key) => localStorage.removeItem(key), marketKey());
  await expect.poll(() => other.evaluate(async (key) => (
    (await navigator.locks.query()).pending?.some((lock) => lock.name === key && lock.mode === 'shared')
  ), marketKey())).toBe(true);
  await other.evaluate((key) => {
    navigator.locks.request(key, () => new Promise<void>((release) => {
      Object.assign(window, { releaseTrade: release });
    }));
    (window as unknown as { releaseSettlement: () => void }).releaseSettlement();
  }, marketKey());

  await expect(page.getByRole('alert')).toContainText('another trade started first');
  await expect(sign(page)).toBeHidden();
  expect(chain.broadcasts).toHaveLength(1);
  await other.evaluate(() => (window as unknown as { releaseTrade: () => void }).releaseTrade());
  await clickSell(page);
  await sign(page).click();
  await expect.poll(() => chain.broadcasts.length).toBe(2);
  chain.mine(chain.broadcasts[1].hash);
  await expect(status(page)).toHaveText('confirmed sell_token', { timeout: 12_000 });
  expect(calledFunctions(chain)).toEqual(['create_allowance', 'sell']);
});
