import { AccountMemory } from '@aeternity/aepp-sdk';
import type { Page } from '@playwright/test';

export const EXTENSION = {
  id: 'test-extension', name: 'Test Wallet', networkId: 'ae_mainnet', type: 'extension' as const,
};

/** An extension on the page: it speaks the wallet protocol and signs with a throwaway key. */
export class TestExtension {
  account = AccountMemory.generate();

  signed: string[] = [];

  rejects = false;

  get address() { return this.account.address; }

  async install(page: Page) {
    await page.exposeFunction('testWalletAddress', () => this.account.address);
    await page.exposeFunction('testWalletSign', async (message: string) => {
      if (this.rejects) return null;
      this.signed.push(message);
      return Buffer.from(await this.account.signMessage(message)).toString('hex');
    });
    await page.addInitScript((info) => {
      const wallet = window as unknown as {
        testWalletAddress: () => Promise<string>;
        testWalletSign: (message: string) => Promise<string | null>;
      };
      const send = (data: object) => window.postMessage(
        { type: 'to_aepp', data: { jsonrpc: '2.0', ...data } },
        window.origin,
      );
      const announce = setInterval(() => send({
        method: 'connection.announcePresence', params: { ...info, origin: window.origin },
      }), 200);
      window.addEventListener('message', async ({ data }) => {
        if (data?.type !== 'to_waellet') return;
        const { id, method, params } = data.data;
        const answer = (result: object) => send({ id, method, result });
        if (method === 'connection.open') {
          clearInterval(announce);
          answer({ ...info, origin: window.origin });
        } else if (method === 'address.subscribe') {
          const address = await wallet.testWalletAddress();
          answer({ subscription: ['connected'], address: { current: { [address]: {} }, connected: {} } });
        } else if (method === 'message.sign') {
          const signature = await wallet.testWalletSign(params.message);
          if (signature) answer({ signature });
          else send({ id, method, error: { code: 4, message: 'Operation rejected by user' } });
        }
      });
    }, EXTENSION);
  }

  /** The page as it is after this extension was connected on an earlier visit. */
  async restoreSession(page: Page) {
    await page.addInitScript(([address, info]) => {
      localStorage.setItem('onboarding:skip', 'true');
      if (localStorage.getItem('test:connected')) return;
      localStorage.setItem('test:connected', 'true');
      localStorage.setItem('account:activeAccount', JSON.stringify(address));
      localStorage.setItem('wallet:walletInfo', JSON.stringify(info));
    }, [this.address, { ...EXTENSION, origin: 'http://localhost' }] as const);
  }
}

/** Nothing in these tests may reach the chain or write to a real service. */
export async function blockWrites(page: Page) {
  await page.route('**/*', (route) => {
    const { hostname } = new URL(route.request().url());
    return route.request().method() === 'GET' || hostname === 'localhost'
      ? route.fallback() : route.abort();
  });
}
