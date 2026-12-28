import { readFileSync } from 'node:fs';
import BigNumber from 'bignumber.js';
import { expect, test, type Page } from '@playwright/test';
import { AeSdk, Contract, Node } from '@aeternity/aepp-sdk';
import { NETWORKS } from '../src/config';

/**
 * The trade card's quotes, checked against the sale contract that would settle them.
 *
 * A real token page in a real browser quotes from the backend's token record, and the
 * contract prices from the chain. The record is pinned to the supply the chain holds right
 * now, so both start from the same state; then the contract itself is asked, by dry-run on
 * the mainnet node the dev server uses, what each quoted trade would cost or pay.
 *
 * The account is seeded through `account:activeAccount` to display wallet balances.
 * Broadcasting is blocked.
 */

const { NODE_URL } = NETWORKS.ae_mainnet;
const ACCOUNT = 'ak_gAWT7XdGs2wtyCMPJe1K1SneofRFeDGf6Sp5ueftdev36XwHH';
// A long-dormant sale, so its supply holds still while a test runs (checked after each).
const TOKEN_NAME = 'LUSCOFUSCO';
const SALE = 'ct_cckp7hwU1rYZPbJB7UUxRu5xS3qgQj4shS9kGe2wasHv6WMAd';

const readAci = (path: string) => JSON.parse(readFileSync(new URL(`../node_modules/${path}`, import.meta.url), 'utf8'));
const SALE_ACI = readAci('bctsl-contracts/generated/AffiliationBondingCurveTokenSale.aci.json');
// A direct dependency, so npm always installs it at the top of node_modules.
const TOKEN_ACI = readAci('dex-contracts-v2/deployment/aci/FungibleTokenFull.aci.json');

const aettos = (amount: string | number) => BigInt(new BigNumber(amount).shiftedBy(18).toFixed(0));
const ae = (value: bigint) => new BigNumber(value.toString()).shiftedBy(-18).toFixed();

let contract: {
  supply: () => Promise<bigint>;
  price: (count: bigint) => Promise<bigint>;
  sellReturn: (count: bigint) => Promise<bigint>;
};

test.beforeAll(async () => {
  const sdk = new AeSdk({ nodes: [{ name: 'mainnet', instance: new Node(NODE_URL) }] });
  const sale = await Contract.initialize({ ...sdk.getContext(), aci: SALE_ACI, address: SALE });
  const token = await Contract.initialize({
    ...sdk.getContext(), aci: TOKEN_ACI, address: (await sale.token_contract()).decodedResult,
  });
  contract = {
    supply: async () => (await token.total_supply()).decodedResult,
    price: async (count) => (await sale.price(count)).decodedResult,
    sellReturn: async (count) => (await sale.sell_return(count)).decodedResult,
  };
});

let supply: bigint;

test.beforeEach(async ({ page }) => {
  supply = await contract.supply();
  await page.addInitScript((account) => {
    window.localStorage.setItem('onboarding:skip', 'true');
    window.localStorage.setItem('account:activeAccount', JSON.stringify(account));
  }, ACCOUNT);
  await page.route(/\/api\/tokens\/[^/?]+(\?|$)/, async (route) => {
    const response = await route.fetch();
    const record = await response.json().catch(() => null);
    if (record?.sale_address !== SALE) return route.fulfill({ response });
    // Match the detail endpoint's scientific notation without rounding the pinned supply.
    const totalSupply = new BigNumber(supply.toString()).toExponential();
    return route.fulfill({ response, json: { ...record, total_supply: totalSupply } });
  });
  await page.route(
    (url) => url.pathname.endsWith('/v3/transactions'),
    (route) => (route.request().method() === 'POST' ? route.abort() : route.continue()),
  );
});

test.afterEach(async () => {
  expect(await contract.supply(), `someone traded #${TOKEN_NAME} during the test; rerun it`).toBe(supply);
});

/** The community page opens on its posts; the trade card is behind the Trade tab. */
const openTradeTab = (page: Page) => page.getByRole('navigation', { name: `#${TOKEN_NAME} community` })
  .getByRole('button', { name: 'Trade', exact: true }).click();

async function openTradeCard(page: Page) {
  await page.goto(`/trends/tokens/${TOKEN_NAME}`);
  await openTradeTab(page);
  const card = page.getByRole('region', { name: `Trade #${TOKEN_NAME}` });
  await expect(card).toBeVisible({ timeout: 30_000 });
  return {
    card,
    pay: card.getByRole('textbox', { name: 'You pay' }),
    receive: card.getByRole('textbox', { name: 'You receive Estimated' }),
  };
}

/** The amount the card fills in once it has the sale contract. */
async function quoted(field: ReturnType<Page['getByRole']>) {
  await expect(field).not.toHaveValue('', { timeout: 30_000 });
  return field.inputValue();
}

function expectSettledAsShown(settled: bigint, shown: string) {
  expect(aettos(shown), `${ae(settled)} AE settles, ${shown} AE shown`).toBe(settled);
}

test.describe(`trade quotes for #${TOKEN_NAME} match its sale contract`, () => {
  test('a cold token page stays usable while its token response is delayed', async ({ page }) => {
    let releaseToken!: () => void;
    const tokenResponse = new Promise<void>((resolve) => { releaseToken = resolve; });
    await page.route(`**/api/tokens/${TOKEN_NAME}`, async (route) => {
      await tokenResponse;
      await route.fallback();
    });
    const loading = page.getByRole('status').filter({ hasText: 'Loading market data' });
    try {
      await page.goto(`/trends/tokens/${TOKEN_NAME}`);
      await expect(page.getByRole('heading', { name: `#${TOKEN_NAME}`, exact: true })).toBeVisible();
      await openTradeTab(page);
      await expect(loading).toBeVisible();
      await expect(page.getByText('Something went wrong.', { exact: true })).toBeHidden();
    } finally {
      releaseToken();
    }
    await expect(page.getByRole('region', { name: `Trade #${TOKEN_NAME}` })).toBeVisible({ timeout: 30_000 });
    await expect(loading).toBeHidden();
  });

  const precisePrefills = {
    decimal: '100000.000000000000000001',
    exponential: '100000000000000000000001e-18',
  };
  Object.entries(precisePrefills).forEach(([format, amount]) => {
    test(`the mobile trade sheet preserves a precise ${format} purchase prefilled by URL`, async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto(`/trends/tokens/${TOKEN_NAME}?trade=buy&amount=${amount}`);
      const card = page.getByRole('region', { name: `Trade #${TOKEN_NAME}` });
      const tokens = precisePrefills.decimal;
      await expect(card).toBeVisible({ timeout: 30_000 });
      await expect(card.getByRole('textbox', { name: 'You receive Estimated' })).toHaveValue(tokens);
      expectSettledAsShown(
        await contract.price(aettos(tokens)),
        await quoted(card.getByRole('textbox', { name: 'You pay' })),
      );
    });
  });

  test('AE to spend: the tokens quoted cost no more than that, fee included', async ({ page }) => {
    const { pay, receive } = await openTradeCard(page);
    await pay.fill('10');
    const cost = await contract.price(aettos(await quoted(receive)));
    expect(cost <= aettos(10), `${ae(cost)} AE`).toBe(true);
    expect(cost >= aettos(9.999), `${ae(cost)} AE`).toBe(true);
  });

  test('tokens to buy: the AE quoted is what the contract charges', async ({ page }) => {
    const { pay, receive } = await openTradeCard(page);
    await receive.fill('100000');
    expectSettledAsShown(await contract.price(aettos(100000)), await quoted(pay));
  });

  test('tokens to sell: the AE quoted is what the contract pays', async ({ page }) => {
    const { card, pay, receive } = await openTradeCard(page);
    await card.getByRole('button', { name: 'Sell', exact: true }).click();
    await pay.fill('100000');
    expectSettledAsShown(await contract.sellReturn(aettos(100000)), await quoted(receive));
  });

  test('AE to receive: selling the tokens quoted pays at least that', async ({ page }) => {
    const { card, pay, receive } = await openTradeCard(page);
    await card.getByRole('button', { name: 'Sell', exact: true }).click();
    await receive.fill('1');
    const paid = await contract.sellReturn(aettos(await quoted(pay)));
    expect(paid >= aettos(1), `${ae(paid)} AE`).toBe(true);
    expect(paid < aettos(1.0001), `${ae(paid)} AE`).toBe(true);
  });
});
