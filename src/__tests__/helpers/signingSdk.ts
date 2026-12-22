type FakeAccount = { address: string; signTransaction: (tx: string) => Promise<string> };
type FakeOptions = { onAccount?: FakeAccount };

/**
 * The part of the SDK that `pinSigner` and contract calls use, with a wallet that can switch
 * accounts at any time. `prompts` lists who was asked for a signature, in order.
 */
export function createSigningSdk(address: string) {
  const prompts: string[] = [];
  let current = address;
  const accountOf = (owner: string): FakeAccount => ({
    address: owner,
    signTransaction: async (tx) => { prompts.push(owner); return tx; },
  });
  // The SDK's contexts look the account up again each time they use it.
  const selected: FakeAccount = {
    get address() { return current; },
    signTransaction: (tx) => accountOf(current).signTransaction(tx),
  };
  const sdk = {
    get address() { return current; },
    _resolveAccount: (other: FakeAccount | string = current): FakeAccount => (
      typeof other === 'string' ? accountOf(other) : other
    ),
    getContext: ({ onAccount = selected, ...options }: FakeOptions = {}) => (
      { ...options, onAccount }
    ),
  };
  return { sdk, prompts, switchTo: (other: string) => { current = other; } };
}

/** Has the account `sdk` signs with sign something, as a contract call does. */
export const requestSignature = (sdk: unknown) => (
  (sdk as ReturnType<typeof createSigningSdk>['sdk']).getContext().onAccount.signTransaction('tx_')
);

/** `requestSignature`, returning the account that signed. */
export async function signAs(sdk: unknown): Promise<string> {
  await requestSignature(sdk);
  return (sdk as ReturnType<typeof createSigningSdk>['sdk']).getContext().onAccount.address;
}
