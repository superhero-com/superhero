import { mkdir, readFile } from 'node:fs/promises';
import {
  expect, test, type Browser, type Page,
} from '@playwright/test';
import * as nip19 from 'nostr-tools/nip19';
import * as nip49 from 'nostr-tools/nip49';
import { generateSecretKey, getPublicKey } from 'nostr-tools/pure';
import { ChatLinks } from './helpers/chat-links';
import { blockWrites, TestExtension } from './helpers/chat-wallet';
import { startNostrRelay } from './helpers/nostr-relay';

const PASSWORD = 'correct horse battery staple extra';
const DEVICE = 'ak_4yo5ZzPDUKCsoucyTX2GfktgoyjxM9cjFUWqkiQsUJrWLdLS7';
const SCREENSHOTS = process.env.CHAT_KEY_SCREENSHOTS;
const SIZES = [{ width: 390, height: 844 }, { width: 1440, height: 1000 }];

let relay: Awaited<ReturnType<typeof startNostrRelay>>;
test.beforeAll(async () => { relay = await startNostrRelay(18777); });
test.afterAll(async () => { await relay?.close(); });

async function shot(page: Page, name: string, sizes = SIZES) {
  if (!SCREENSHOTS) return;
  await mkdir(SCREENSHOTS, { recursive: true });
  const before = page.viewportSize()!;
  for (let index = 0; index < sizes.length; index += 1) {
    /* eslint-disable no-await-in-loop */
    await page.setViewportSize(sizes[index]);
    await page.waitForTimeout(500);
    await page.screenshot({ path: `${SCREENSHOTS}/${name}-${sizes[index].width}.png` });
    /* eslint-enable no-await-in-loop */
  }
  await page.setViewportSize(before);
}

/** A page of a browser that has this extension connected. */
async function openBrowser(
  browser: Browser,
  extension: TestExtension,
  links: ChatLinks,
  { locale = 'en-US', viewport = SIZES[1] } = {},
) {
  const context = await browser.newContext({
    baseURL: 'http://localhost:5186', viewport, locale, serviceWorkers: 'block',
  });
  const page = await context.newPage();
  page.setDefaultTimeout(20_000);
  await blockWrites(page);
  await page.route('**/api/rooms/config', (route) => route.fulfill({ json: { relay_url: relay.url, admin_pubkey: '' } }));
  await page.route(/\/api\/rooms\?/, (route) => route.fulfill({ json: { items: [] } }));
  await page.route(/\/api\/accounts\/chain-names/, (route) => route.fulfill({
    json: { [extension.address]: 'jc.chain' },
  }));
  await links.mock(page);
  await extension.install(page);
  await extension.restoreSession(page);
  return page;
}

const dialog = (page: Page) => page.getByRole('dialog');
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const short = (npub: string) => `${npub.slice(0, 9)}…${npub.slice(-4)}`;
const composer = (page: Page) => page.getByLabel('Message', { exact: true });

async function fillNewPassword(page: Page) {
  await dialog(page).getByLabel('New password').fill(PASSWORD);
  await dialog(page).getByLabel('Repeat password').fill(PASSWORD);
}

/** Creates a chat account through the UI; returns the recovery file the browser downloaded. */
async function createChatAccount(page: Page) {
  await button(page, 'Create a chat account').first().click();
  await fillNewPassword(page);
  await button(page, 'Continue').click();
  await expect(button(page, 'Link to my wallet')).toBeDisabled();
  const downloading = page.waitForEvent('download');
  await button(page, 'Download recovery file').click();
  const download = await downloading;
  const text = await readFile(await download.path(), 'utf8');
  await button(page, 'Link to my wallet').click();
  await expect(dialog(page)).toBeHidden();
  return { name: download.suggestedFilename(), text };
}

async function unlock(page: Page) {
  await button(page, 'Unlock chat').first().click();
  await dialog(page).getByLabel('Password').fill(PASSWORD);
  await dialog(page).getByRole('button', { name: 'Unlock chat' }).click();
  await expect(dialog(page)).toBeHidden();
}

/** Which factor made the wallet decides what the menu says; no secret is needed for that. */
const saveVault = (page: Page, seed: 'passkey' | 'phrase') => page.evaluate(async (from) => {
  const vaultPath = '/src/features/wallet/vault-store.ts';
  const seedPath = '/src/features/wallet/passkey-seed.ts';
  const [{ createIndexedDbVaultStore }, { seedPrfSalt }] = await Promise.all([
    import(vaultPath), import(seedPath),
  ]);
  const prfSalt = btoa(String.fromCharCode(...seedPrfSalt()));
  await createIndexedDbVaultStore().save({
    factors: from === 'passkey'
      ? [{ type: 'webauthn-prf', webauthn: { prfSalt } }] : [{ type: 'passphrase' }],
  });
}, seed);

test('creates a chat account, unlocks it after a reload and opens it in another browser', async ({ browser }) => {
  const links = new ChatLinks();
  const extension = new TestExtension();
  const page = await openBrowser(browser, extension, links);
  await page.goto('/chat');
  await expect(button(page, 'Create a chat account').first()).toBeVisible();
  await expect(button(page, 'Unlock chat')).toHaveCount(0);
  // Light text: the app's default heading colour cannot be read on this card.
  await expect(page.getByRole('heading', { name: 'Set up chat' }).first()).toHaveCSS('color', 'rgb(255, 250, 250)');
  await shot(page, 'setup');

  if (SCREENSHOTS) {
    await button(page, 'Create a chat account').first().click();
    await fillNewPassword(page);
    await shot(page, 'create');
    await button(page, 'Continue').click();
    await expect(button(page, 'Download recovery file')).toBeVisible();
    await shot(page, 'file');
    await button(page, 'Close').click();
  }
  expect(extension.signed).toEqual([]);

  const file = await createChatAccount(page);
  const npub = links.links.get(extension.address)!;
  expect(links.submissions).toBe(1);
  expect(extension.signed).toEqual([`link:${extension.address}:nostr:${npub}:1`]);
  expect(file.name).toMatch(/^superhero-chat-[a-z0-9]{8}\.txt$/);
  expect(file.text).toContain(extension.address);
  expect(file.text).toContain(npub);

  // The file is a standard NIP-49 key, which other apps can open.
  const token = file.text.match(/^ncryptsec1\S+$/m)![0];
  const secret = nip49.decrypt(token, PASSWORD);
  expect(nip19.npubEncode(getPublicKey(secret))).toBe(npub);

  // Neither the key nor the password is anywhere in the browser's storage.
  const stored = await page.evaluate(async () => {
    const all: unknown[] = [{ ...localStorage }, { ...sessionStorage }];
    const databases = await indexedDB.databases();
    await Promise.all(databases.map(({ name }) => new Promise<void>((resolve, reject) => {
      const opening = indexedDB.open(name!);
      opening.onerror = () => reject(opening.error);
      opening.onsuccess = () => {
        const db = opening.result;
        const stores = [...db.objectStoreNames];
        if (!stores.length) { db.close(); resolve(); return; }
        const transaction = db.transaction(stores);
        stores.forEach((store) => {
          const reading = transaction.objectStore(store).getAll();
          reading.onsuccess = () => all.push(reading.result);
        });
        transaction.oncomplete = () => { db.close(); resolve(); };
      };
    })));
    return JSON.stringify(all);
  });
  expect(stored).toContain(token);
  [Buffer.from(secret).toString('hex'), nip19.nsecEncode(secret), PASSWORD]
    .forEach((plain) => expect(stored).not.toContain(plain));

  // The session is open: a direct message can be written.
  const peer = getPublicKey(generateSecretKey());
  await page.goto(`/chat/dm/${peer}`);
  await expect(button(page, 'Unlock chat').first()).toBeVisible();
  await expect(composer(page)).toHaveCount(0);
  await shot(page, 'locked');
  await button(page, 'Unlock chat').first().click();
  await dialog(page).getByLabel('Password').fill('not the password');
  await dialog(page).getByRole('button', { name: 'Unlock chat' }).click();
  await expect(dialog(page).getByRole('alert')).toHaveText('Wrong password. Try again.');
  await shot(page, 'unlock');
  await dialog(page).getByLabel('Password').fill(PASSWORD);
  await dialog(page).getByRole('button', { name: 'Unlock chat' }).click();
  await expect(composer(page)).toBeVisible();
  await composer(page).fill('Hello from my extension');
  await button(page, 'Send message').click();
  await expect(page.locator('.chat-message-list').getByText('Hello from my extension')).toBeVisible();
  expect(extension.signed).toHaveLength(1);

  // The same wallet in another browser: import only, no second link, same messages.
  const other = await openBrowser(browser, extension, links);
  await other.goto(`/chat/dm/${peer}`);
  await expect(other.getByText('This wallet already has a chat account.').first()).toBeVisible();
  await expect(button(other, 'Create a chat account')).toHaveCount(0);
  await shot(other, 'already-linked');
  await button(other, 'Import').first().click();
  await shot(other, 'import');
  await dialog(other).locator('input[type="file"]').setInputFiles({
    name: file.name, mimeType: 'text/plain', buffer: Buffer.from(file.text),
  });
  await dialog(other).getByLabel('Recovery file password').fill(PASSWORD);
  await shot(other, 'import-password');
  await dialog(other).getByRole('button', { name: 'Import' }).click();
  await expect(composer(other)).toBeVisible();
  await expect(other.locator('.chat-message-list').getByText('Hello from my extension')).toBeVisible();
  expect(links.submissions).toBe(1);
  expect(extension.signed).toHaveLength(1);
  await page.context().close();
  await other.context().close();
});

test('refuses keys that belong elsewhere and never offers to create when the check fails', async ({ browser }) => {
  const links = new ChatLinks();
  const extension = new TestExtension();
  links.unreachable.add(extension.address);
  const page = await openBrowser(browser, extension, links);
  await page.goto('/chat');
  await expect(button(page, 'Retry').first()).toBeVisible();
  await expect(button(page, 'Create a chat account')).toHaveCount(0);
  await shot(page, 'check-failed');
  links.unreachable.clear();
  await button(page, 'Retry').first().click();

  // Linked to another wallet.
  const taken = generateSecretKey();
  links.links.set(DEVICE, nip19.npubEncode(getPublicKey(taken)));
  await button(page, 'Import a chat account').first().click();
  await dialog(page).getByLabel('Or paste your key').fill(nip19.nsecEncode(taken));
  await fillNewPassword(page);
  await dialog(page).getByRole('button', { name: 'Import' }).click();
  await expect(dialog(page).getByRole('alert')).toContainText('linked to another wallet');
  await shot(page, 'other-wallet');

  // The wallet says no, then yes.
  const own = generateSecretKey();
  await dialog(page).getByRole('button', { name: 'Change' }).click();
  await dialog(page).getByLabel('Or paste your key').fill(nip19.nsecEncode(own));
  await fillNewPassword(page);
  extension.rejects = true;
  await dialog(page).getByRole('button', { name: 'Import' }).click();
  await expect(dialog(page).getByRole('alert')).toContainText('didn’t confirm');
  expect(links.submissions).toBe(0);
  extension.rejects = false;
  await dialog(page).getByRole('button', { name: 'Import' }).click();
  await expect(dialog(page)).toBeHidden();
  expect(links.links.get(extension.address)).toBe(nip19.npubEncode(getPublicKey(own)));
  await page.context().close();
});

test('switches between a wallet on this device and the extension, and chat follows', async ({ browser }) => {
  const links = new ChatLinks();
  const extension = new TestExtension();
  const page = await openBrowser(browser, extension, links);
  const derived = nip19.npubEncode(getPublicKey(generateSecretKey()));
  links.links.set(DEVICE, derived);
  await page.addInitScript(([address, npub]) => {
    localStorage.setItem('wallet.inlineManifest', JSON.stringify({
      accounts: [{ index: 0, address, label: 'Account 1' }], activeAddress: address,
    }));
    localStorage.setItem('chat_derived_npubs', JSON.stringify({ [address]: npub }));
  }, [DEVICE, derived]);
  const peer = getPublicKey(generateSecretKey());
  await page.goto(`/chat/dm/${peer}`);
  await saveVault(page, 'passkey');
  await createChatAccount(page);
  await expect(composer(page)).toBeVisible();
  await composer(page).fill('Only for the extension account');
  await button(page, 'Send message').click();
  const message = page.getByText('Only for the extension account');
  await expect(message.first()).toBeVisible();

  const menu = page.getByRole('menu');
  const row = (address: string) => menu.getByRole('menuitem', { name: new RegExp(address.slice(0, 6)) });
  await button(page, 'Account menu').click();
  await expect(menu).toContainText(/Browser extensionChat: npub1\w+…\w{4}/);
  await expect(row(DEVICE)).toContainText(`PasskeyChat: ${short(derived)}`);
  await shot(page, 'account-menu', [SIZES[1]]);
  await page.keyboard.press('Escape');

  // Chat has its own list: what each key is, and the wallet it is linked to.
  const current = page.locator('.chat-account');
  await expect(current).toContainText('Private key');
  await expect(current).toContainText('Linked to jc.chain');
  await current.click();
  await expect(dialog(page).getByRole('listitem')).toHaveCount(2);
  const passkeyChat = dialog(page).getByRole('button', { name: new RegExp(short(derived)) });
  await expect(passkeyChat).toContainText('Passkey');
  await expect(passkeyChat).toContainText('Linked to ak_4yo');
  await expect(dialog(page).locator('[aria-current="true"]')).toContainText('Private key');
  await shot(page, 'chat-accounts');
  await passkeyChat.click();
  await expect(dialog(page)).toBeHidden();
  await expect(composer(page)).toHaveCount(0);
  await expect(message).toHaveCount(0);
  await expect(button(page, 'Unlock chat').first()).toBeVisible();

  // The extension has another account selected: say so, and stay.
  const original = extension.account;
  extension.account = new TestExtension().account;
  await button(page, 'Account menu').click();
  await row(original.address).or(menu.getByRole('menuitem', { name: /jc\.chain/ })).click();
  await expect(menu.getByRole('alert')).toContainText('in your wallet, then try again');
  await shot(page, 'menu-other-account', [SIZES[1]]);

  extension.account = original;
  await menu.getByRole('menuitem', { name: /jc\.chain/ }).click();
  await expect(menu).toBeHidden();
  await expect(message).toHaveCount(0);
  await unlock(page);
  await expect(message.first()).toBeVisible();
  expect(extension.signed).toHaveLength(1);
  await page.context().close();
});

test('names the chat account of a wallet, adds a wallet, and imports a chat account', async ({ browser }) => {
  const links = new ChatLinks();
  const extension = new TestExtension();
  const page = await openBrowser(browser, extension, links, { viewport: SIZES[0] });
  const openMenu = async () => {
    await page.goto('/faq');
    await button(page, 'Open Menu').click();
  };
  const menu = page.getByRole('dialog', { name: 'Menu' });
  await openMenu();
  await expect(menu).toContainText('No chat account linked');
  await shot(page, 'menu-not-set-up', [SIZES[0]]);

  links.links.set(extension.address, nip19.npubEncode(getPublicKey(generateSecretKey())));
  await openMenu();
  await expect(menu).toContainText('Import needed');
  await shot(page, 'menu-key-elsewhere', [SIZES[0]]);

  const secret = generateSecretKey();
  const npub = nip19.npubEncode(getPublicKey(secret));
  links.links.set(extension.address, npub);
  const ncryptsec = nip49.encrypt(secret, PASSWORD, 16);
  const save = (origin: 'created' | 'imported') => page.evaluate(async (key) => {
    const path = '/src/features/chat/identity/chat-key-store.ts';
    const { saveChatKey } = await import(path);
    await saveChatKey(key);
  }, {
    address: extension.address, ncryptsec, npub, origin, createdAt: 1,
  });
  await save('imported');
  await openMenu();
  await expect(menu).toContainText(`Chat: ${short(npub)}`);
  await expect(menu).not.toContainText(/Import/);
  await shot(page, 'menu-linked', [SIZES[0]]);

  // The wallet still has the active account selected, then another one.
  await menu.getByRole('button', { name: 'Add account' }).click();
  await button(page, 'I already have a wallet').or(page.locator('[data-path="connect"]')).first().click();
  await button(page, 'Connect wallet').click();
  await expect(page.getByRole('alert')).toContainText('already here');
  const first = extension.account;
  extension.account = new TestExtension().account;
  await button(page, 'Connect wallet').click();
  await expect(page.getByRole('heading', { name: 'Add account' })).toBeHidden();
  await openMenu();
  await expect(menu.getByRole('listitem')).toHaveCount(1);
  await expect(menu.getByRole('listitem')).toContainText('jc.chain');
  extension.account = first;
  await menu.getByRole('listitem').getByRole('button').click();
  await expect(menu).toBeHidden();

  // A file is added to the wallet it belongs to, whichever account is active.
  const other = generateSecretKey();
  const otherNpub = nip19.npubEncode(getPublicKey(other));
  links.links.set(DEVICE, otherNpub);
  await page.goto('/chat');
  await page.locator('.chat-account').click();
  await expect(dialog(page).getByRole('listitem')).toHaveCount(1);
  await button(page, 'Add chat account').click();
  await button(page, 'Import a chat account').click();
  await dialog(page).getByLabel('Or paste your key').fill(nip49.encrypt(other, PASSWORD, 16));
  await dialog(page).getByLabel('Recovery file password').fill(PASSWORD);
  await dialog(page).getByRole('button', { name: 'Import' }).click();
  await expect(dialog(page).getByRole('listitem')).toHaveCount(2);
  await expect(dialog(page).getByRole('listitem').last()).toContainText(short(otherNpub));
  await expect(dialog(page).getByRole('listitem').last()).toContainText('Private key');
  expect(extension.signed).toEqual([]);
  await shot(page, 'chat-imported', [SIZES[0]]);
  await page.context().close();
});

test('tells a passkey wallet from a recovery phrase wallet', async ({ browser }) => {
  const links = new ChatLinks();
  const page = await openBrowser(browser, new TestExtension(), links, { viewport: SIZES[0] });
  const npub = nip19.npubEncode(getPublicKey(generateSecretKey()));
  links.links.set(DEVICE, npub);
  await page.goto('/faq');
  await page.evaluate(([address, derived]) => {
    localStorage.setItem('account:activeAccount', JSON.stringify(address));
    localStorage.removeItem('wallet:walletInfo');
    localStorage.setItem('wallet.inlineManifest', JSON.stringify({
      accounts: [{ index: 0, address, label: 'Account 1' }], activeAddress: address,
    }));
    localStorage.setItem('chat_derived_npubs', JSON.stringify({ [address]: derived }));
  }, [DEVICE, npub]);
  const expectNote = async (text: string, name: string) => {
    await page.goto('/faq');
    await button(page, 'Open Menu').click();
    await expect(page.getByRole('dialog', { name: 'Menu' })).toContainText(text);
    await shot(page, name, [SIZES[0]]);
  };
  await expectNote(npub.slice(-4), 'menu-this-wallet');
  await saveVault(page, 'passkey');
  await expectNote('Passkey', 'menu-passkey');
  await saveVault(page, 'phrase');
  await expectNote('Recovery phrase', 'menu-phrase');
  await page.context().close();
});

test('reads right to left in Arabic', async ({ browser }) => {
  const extension = new TestExtension();
  const page = await openBrowser(browser, extension, new ChatLinks(), { locale: 'ar', viewport: SIZES[0] });
  await page.goto('/chat');
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await expect(button(page, 'إنشاء حساب دردشة').first()).toBeVisible();
  await shot(page, 'setup-ar');
  await button(page, 'إنشاء حساب دردشة').first().click();
  await expect(dialog(page)).toBeVisible();
  await shot(page, 'create-ar');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
    .toBe(true);
  await page.context().close();
});
