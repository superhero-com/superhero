import {
  fireEvent, render, screen, within,
} from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import {
  afterEach, describe, expect, it, vi,
} from 'vitest';
import { CONFIG } from '@/config';
import AddTokens from '../AddTokens';

const wallet = vi.hoisted(() => ({ activeAccount: 'ak_test', sdk: {} }));
vi.mock('@/hooks', () => ({ useAeSdk: () => wallet }));
vi.mock('@/components/ConnectWalletButton', () => ({ ConnectWalletButton: () => <button type="button">Connect</button> }));
vi.mock('@/libs/dex', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/libs/dex')>(),
  initDexContracts: async () => ({
    factory: {
      get_pair: async (address: string) => {
        if (address === 'ct_unavailable') throw new Error('offline');
        return { decodedResult: address === 'ct_existing' ? 'ct_pool' : null };
      },
    },
  }),
}));

const page = () => <MemoryRouter><AddTokens /></MemoryRouter>;

describe('Wallet pool discovery', () => {
  afterEach(() => {
    wallet.activeAccount = 'ak_test';
    vi.unstubAllGlobals();
  });

  it('links both existing and new AE pairs to the real deposit route and distinguishes failed checks', async () => {
    const data = ['ct_existing', 'ct_new', 'ct_unavailable', CONFIG.DEX_WAE].map((address, i) => ({
      contract_id: address, amount: '12', decimals: 0, symbol: ['ONE', 'TWO', 'THREE', 'WAE'][i],
    }));
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ data }) })));
    const { rerender } = render(page());
    expect(await screen.findByText('No AE pool found')).toBeVisible();
    expect(screen.getByText('12 ONE')).toBeVisible();
    expect(screen.getByRole('link', { name: /add liquidity/i })).toHaveAttribute('href', '/defi/pool?from=AE&to=ct_existing');
    expect(screen.getByRole('link', { name: /create pool/i })).toHaveAttribute('href', '/defi/pool?from=AE&to=ct_new');
    expect(screen.getByRole('link', { name: /check pool/i })).toHaveAttribute('href', '/defi/pool?from=AE&to=ct_unavailable');
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'wae' } });
    const row = within(screen.getByRole('article'));
    expect(row.getByRole('link')).toHaveAttribute('href', '/defi/wrap');
    wallet.activeAccount = '';
    rerender(page());
    expect(screen.queryByRole('article')).toBeNull();
    expect(screen.getByRole('button', { name: 'Connect' })).toBeVisible();
  });
});
