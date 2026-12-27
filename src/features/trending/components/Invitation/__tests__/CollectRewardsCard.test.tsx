import { encode, Encoding } from '@aeternity/aepp-sdk';
import BigNumber from 'bignumber.js';
import {
  act, fireEvent, render, screen, waitFor,
} from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createStore } from 'jotai';
import {
  beforeEach, describe, expect, it, vi,
} from 'vitest';

import {
  aettos, createFakeAffiliationTreasury, invitationNetwork, type FakeAffiliationTreasury,
} from '@/__tests__/helpers/fakeAffiliationTreasury';
import { sdkWrapper } from '@/__tests__/helpers/sdkWrapper';
import { createSigningSdk, signAs } from '@/__tests__/helpers/signingSdk';
import { OpenAPI } from '@/api/generated';
import { activeAccountAtom } from '@/atoms/accountAtoms';
import { AccountChangedError } from '@/utils/pinSigner';
import CollectRewardsCard from '../CollectRewardsCard';

const chain = vi.hoisted(() => ({
  treasury: undefined as FakeAffiliationTreasury | undefined,
  // What the app set the treasury up with, which signs its calls.
  sdk: undefined as unknown,
}));
vi.mock('bctsl-sdk', async (importOriginal) => ({
  ...(await importOriginal<typeof import('bctsl-sdk')>()),
  initCommunityFactory: vi.fn(async (sdk: unknown) => ({
    affiliationTreasury: async () => {
      chain.sdk = sdk;
      return chain.treasury!.model;
    },
  })),
}));

const account = (seed: number) => encode(new Uint8Array(32).fill(seed), Encoding.AccountAddress);
const INVITER = account(1);
const friends = [2, 3, 4, 5, 6, 7, 8, 9].map(account);

let store: ReturnType<typeof createStore>;
let treasury: FakeAffiliationTreasury;
let signer: ReturnType<typeof createSigningSdk>;

beforeEach(() => {
  store = createStore();
  store.set(activeAccountAtom, INVITER);
  signer = createSigningSdk(INVITER);
  chain.sdk = signer.sdk;
  treasury = createFakeAffiliationTreasury({ caller: () => signAs(chain.sdk) });
  chain.treasury = treasury;
  OpenAPI.BASE = 'https://api.test';
  vi.stubGlobal('fetch', vi.fn(invitationNetwork(treasury)));
  // The card logs failed reads and withdrawals; the tests check what it shows instead.
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

/** Friends who joined through the inviter's links, each then spending in token sales. */
function friendsBought(...spent: string[]) {
  spent.forEach((ae, i) => {
    treasury.joined(friends[i], INVITER);
    treasury.recordSale(friends[i], aettos(ae));
  });
}

function openCard() {
  const App = sdkWrapper(signer.sdk, { store });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <App><CollectRewardsCard /></App>
    </QueryClientProvider>,
  );
}

const collectButton = () => screen.getByRole('button', {
  name: /claim rewards|not eligible yet|no rewards yet|withdrawing/i,
});
/** The AE the card offers to pay out, without the formatter's padding. */
const availableAe = () => {
  const shown = screen.getByText('Accrued rewards').parentElement!.textContent!;
  return new BigNumber(shown.match(/rewards([\d.,]+)AE/)![1].replace(/,/g, '')).toFixed();
};

describe('collecting invite rewards', () => {
  it('recovers a failed balance read without showing an invented balance', async () => {
    friendsBought('10', '10', '10', '10');
    vi.spyOn(treasury.model, 'getAccumulatedRewards').mockRejectedValueOnce(new Error('Offline'));
    openCard();
    expect(await screen.findByRole('alert')).toHaveTextContent('Refresh');
    expect(collectButton()).toBeDisabled();
    expect(screen.queryByText('Accrued rewards')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    await waitFor(() => expect(collectButton()).toBeEnabled());
    expect(availableAe()).toBe('0.12');
    expect(treasury.signed).toEqual([]);
  });

  it('shows the last direct friend short of 10 AE without rounding them up', async () => {
    friendsBought('10', '10', '10', '9.999');
    openCard();
    expect(await screen.findByText('3/4 reached')).toBeInTheDocument();
    expect(screen.getByText('9.999 / 10 AE')).toBeInTheDocument();
    expect(collectButton()).toBeDisabled();
  });

  it('keeps the rewards locked until four invitees have each spent 10 AE', async () => {
    friendsBought('10', '4', '7.5');
    openCard();

    expect(await screen.findByText('1/4 reached')).toBeInTheDocument();
    expect(screen.getByText('3 more invitees need to reach 10 AE')).toBeInTheDocument();
    expect(screen.getByText('2 invitees still accumulating')).toBeInTheDocument();
    // The one who qualified first, then the rest by how close they are.
    const progress = [friends[0], friends[2], friends[1]].map((friend) => (
      screen.getByText(friend).parentElement!.textContent
    ));
    expect(progress).toEqual([
      `${friends[0]}Reached`,
      `${friends[2]}7.50 / 10 AE`,
      `${friends[1]}4.00 / 10 AE`,
    ]);
    // Rewards accrue before the threshold: 0.3% of the 21.5 AE spent.
    expect(availableAe()).toBe('0.0645');

    expect(collectButton()).toHaveTextContent('Not eligible yet');
    expect(collectButton()).toBeDisabled();
  });

  it('lists the six invitees closest to qualifying and counts the rest', async () => {
    friendsBought('9', '8', '7', '6', '5', '4', '3', '2');
    openCard();

    expect(await screen.findByText('+2 more')).toBeInTheDocument();
    expect(screen.getByText('9.00 / 10 AE')).toBeInTheDocument();
    expect(screen.getByText('4.00 / 10 AE')).toBeInTheDocument();
    expect(screen.queryByText('3.00 / 10 AE')).not.toBeInTheDocument();
  });

  it('pays the rewards out to the inviter once four invitees qualify', async () => {
    friendsBought('10', '10', '10', '12');
    const before = treasury.balanceOf(INVITER);
    openCard();

    expect(await screen.findByText('Eligible to withdraw')).toBeInTheDocument();
    expect(screen.getByText('4/4 reached')).toBeInTheDocument();
    await waitFor(() => expect(collectButton()).toBeEnabled());
    expect(availableAe()).toBe('0.126');

    fireEvent.click(collectButton());

    await waitFor(() => expect(collectButton()).toHaveTextContent('No rewards yet'));
    expect(collectButton()).toBeDisabled();
    expect(availableAe()).toBe('0');
    expect(treasury.signed).toEqual([{ entrypoint: 'withdraw', caller: INVITER }]);
    expect(treasury.balanceOf(INVITER) - before).toBe(aettos('0.126'));
  });

  it('shows the withdrawal in progress and accepts no second one meanwhile', async () => {
    friendsBought('10', '10', '10', '10');
    openCard();
    await waitFor(() => expect(collectButton()).toBeEnabled());
    const wallet = treasury.pauseWallet();

    fireEvent.click(collectButton());
    await waitFor(() => expect(collectButton()).toHaveTextContent('Withdrawing...'));
    expect(collectButton()).toBeDisabled();
    fireEvent.click(collectButton());
    wallet.resume();

    await waitFor(() => expect(collectButton()).toHaveTextContent('No rewards yet'));
    expect(wallet.requests).toEqual([{ entrypoint: 'withdraw', caller: INVITER }]);
  });

  it('keeps the rewards and lets the user retry when they decline in the wallet', async () => {
    friendsBought('10', '10', '10', '10');
    openCard();
    await waitFor(() => expect(collectButton()).toBeEnabled());
    treasury.declineNextSignature();

    const before = treasury.balanceOf(INVITER);

    fireEvent.click(collectButton());

    expect(await screen.findByRole('alert')).toHaveTextContent('Operation rejected by user');
    expect(collectButton()).toBeEnabled();
    expect(availableAe()).toBe('0.12');
    expect(treasury.signed).toEqual([]);

    fireEvent.click(collectButton());

    await waitFor(() => expect(collectButton()).toHaveTextContent('No rewards yet'));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(treasury.signed).toEqual([{ entrypoint: 'withdraw', caller: INVITER }]);
    expect(treasury.balanceOf(INVITER) - before).toBe(aettos('0.12'));
  });

  describe('when the wallet switches to another account', () => {
    const OTHER = account(20);

    it('ignores answers about the previous account that arrive late', async () => {
      friendsBought('10', '10', '10', '10');
      treasury.joined(friends[4], OTHER);
      treasury.recordSale(friends[4], aettos('10'));
      const releaseInviterReads = treasury.holdReadsAbout(INVITER);
      openCard();

      act(() => store.set(activeAccountAtom, OTHER));
      expect(await screen.findByText('1/4 reached')).toBeInTheDocument();
      await act(async () => {
        releaseInviterReads();
        await new Promise((resolve) => { setTimeout(resolve, 0); });
      });

      expect(screen.getByText('1/4 reached')).toBeInTheDocument();
      expect(availableAe()).toBe('0.03');
      expect(collectButton()).toBeDisabled();
    });

    it('asks for no signature when the switch comes while it opens the treasury', async () => {
      friendsBought('10', '10', '10', '10');
      openCard();
      await waitFor(() => expect(collectButton()).toBeEnabled());
      const network = invitationNetwork(treasury);
      vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
        signer.switchTo(OTHER);
        return network(input);
      }));

      fireEvent.click(collectButton());

      expect(await screen.findByRole('alert')).toHaveTextContent(new AccountChangedError().message);
      expect(signer.prompts).toEqual([]);
    });

    it('stops offering the previous account\'s rewards while it reads the new one\'s', async () => {
      friendsBought('10', '10', '10', '10');
      openCard();
      await waitFor(() => expect(collectButton()).toBeEnabled());
      treasury.holdReadsAbout(OTHER);

      act(() => store.set(activeAccountAtom, OTHER));

      await waitFor(() => expect(collectButton()).toBeDisabled());
      expect(screen.queryByText('Accrued rewards')).not.toBeInTheDocument();
      expect(screen.queryByText('Eligible to withdraw')).not.toBeInTheDocument();
    });
  });

  it('stops offering the rewards once the wallet disconnects', async () => {
    friendsBought('10', '10', '10', '10');
    openCard();
    await waitFor(() => expect(collectButton()).toBeEnabled());

    act(() => store.set(activeAccountAtom, undefined));

    await waitFor(() => expect(collectButton()).toBeDisabled());
    expect(screen.queryByText('Accrued rewards')).not.toBeInTheDocument();
  });

  it('shows an account nobody has bought through yet as not started, not as an error', async () => {
    openCard();

    expect(await screen.findByText('0/4 reached')).toBeInTheDocument();
    expect(screen.getByText('4 more invitees need to reach 10 AE')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(collectButton()).toHaveTextContent('Not eligible yet');
    expect(collectButton()).toBeDisabled();
  });
});
