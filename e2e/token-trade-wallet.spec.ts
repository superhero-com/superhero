import { expect, test, type Page } from '@playwright/test';
import { decodeTradeCall, mockMarket, origin } from './helpers/fake-trade-market';

/**
 * A buy and a sell through what a user meets: the in-page wallet's prompt, opened with a
 * passphrase, and the transaction banner. The card, the prompt and the chain have to agree
 * on the limit each trade is signed with.
 */

const fixture = `${origin}/e2e/helpers/token-trade-wallet.html`;
// The fixture's vault opens with it.
const PASSPHRASE = 'example passphrase';

test.use({ serviceWorkers: 'block' });

const balance = (page: Page) => page.getByTestId('token-balance');
const banner = (page: Page) => page.locator('[data-transaction-notification]');
const prompt = (page: Page) => page.getByRole('dialog', { name: 'Confirm this transaction' });
/** A value the card shows in its summary, next to `label`. */
const cardValue = (page: Page, label: string) => (
  page.locator('.trade-summary > div', { hasText: label }).locator('bdi').textContent()
);
/** A row of the decoded transaction the wallet asks to sign. */
const promptRow = (page: Page, label: string) => (
  prompt(page).locator('dt', { hasText: label }).locator('xpath=following-sibling::dd')
);

async function sign(page: Page, title: string) {
  await expect(prompt(page).getByText(title, { exact: true })).toBeVisible();
  await prompt(page).getByLabel('Passphrase').fill(PASSPHRASE);
  await prompt(page).getByRole('button', { name: 'Approve & sign' }).click();
}

test('a buy is signed in the page for the card’s maximum spend and confirmed in the banner', async ({ page, context }) => {
  const { chain } = await mockMarket(context);
  await page.goto(fixture);
  await expect(balance(page)).toHaveText('100');

  await page.getByRole('textbox', { name: 'You receive Estimated' }).fill('1');
  await page.getByRole('button', { name: 'Buy #EXAMPLE' }).click();
  await expect(prompt(page)).toBeVisible();
  await expect(promptRow(page, 'AE sent with call')).toHaveText(
    (await cardValue(page, 'Maximum spend'))!,
  );
  await sign(page, 'Buy tokens');

  await expect(prompt(page)).toBeHidden();
  await expect(banner(page)).toContainText('Transaction confirmed');
  await expect(balance(page)).toHaveText('101');
  expect(chain.broadcasts.map(({ call }) => decodeTradeCall(call).functionName)).toEqual(['buy']);
});

test('a sell is signed in the page after its allowance, for the card’s minimum return', async ({ page, context }) => {
  const { chain } = await mockMarket(context);
  await page.goto(fixture);
  await expect(balance(page)).toHaveText('100');

  await page.getByRole('button', { name: 'Sell', exact: true }).click();
  await page.getByRole('textbox', { name: 'You pay' }).fill('1');
  const minimumReturn = (await cardValue(page, 'Minimum you receive'))!;
  await page.getByRole('button', { name: 'Sell #EXAMPLE' }).click();
  await sign(page, 'Approve token spending');
  await expect(banner(page)).toContainText('Allowance approved');

  await expect(promptRow(page, 'Minimum AE returned')).toHaveText(minimumReturn);
  await sign(page, 'Sell tokens');

  await expect(prompt(page)).toBeHidden();
  await expect(banner(page)).toContainText('Transaction confirmed');
  await expect(balance(page)).toHaveText('99');
  expect(chain.broadcasts.map(({ call }) => decodeTradeCall(call).functionName))
    .toEqual(['create_allowance', 'sell']);
});
