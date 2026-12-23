import type { AeSdkAepp, Encoded } from '@aeternity/aepp-sdk';

type Request = { id: number; method: string; params: any };

/**
 * A wallet extension at the other end of the SDK's own connection. It signs as the account each
 * request names, which `prompts` lists in order. Like a real one, it leaves a request sent over a
 * closed session unanswered.
 */
export function createExtensionWallet() {
  const prompts: string[] = [];
  let current: string;
  let session: { deliver: (message: object) => void; close: () => void } | undefined;
  const accounts = () => ({ current: { [current]: {} }, connected: {} });

  const answers: Record<string, (params: any) => object> = {
    'connection.open': () => ({ id: 'extension', name: 'Extension', networkId: 'ae_uat' }),
    'address.subscribe': () => ({ subscription: ['connected'], address: accounts() }),
    // The SDK reads the signer of a transaction from its sender, so no real signature is needed.
    'transaction.sign': ({ onAccount, tx }) => {
      prompts.push(onAccount);
      return { signedTransaction: tx };
    },
  };

  const openConnection = () => {
    let own: typeof session;
    return {
      connect: (onMessage: (message: object) => void, onDisconnect: () => void) => {
        own = { deliver: (message) => onMessage({ jsonrpc: '2.0', ...message }), close: onDisconnect };
        session = own;
      },
      sendMessage: async ({ id, method, params }: Request) => {
        if (session !== own) return;
        const result = answers[method](params);
        await Promise.resolve();
        own!.deliver({ id, method, result });
      },
    };
  };

  return {
    prompts,
    connect: async (sdk: AeSdkAepp, address: string) => {
      current = address;
      await sdk.connectToWallet(openConnection() as any);
      await sdk.subscribeAddress('subscribe' as any, 'connected');
    },
    disconnect: () => {
      const { close } = session!;
      session = undefined;
      close();
    },
    switchTo: (address: string) => {
      current = address;
      session!.deliver({ method: 'address.update', params: accounts() });
    },
  };
}

/** Has the account `sdk` signs with sign `tx`, as a contract call or a name claim does. */
export const signWith = (sdk: { getContext: AeSdkAepp['getContext'] }, tx: Encoded.Transaction) => (
  sdk.getContext().onAccount!.signTransaction(tx, { networkId: 'ae_uat' })
);
