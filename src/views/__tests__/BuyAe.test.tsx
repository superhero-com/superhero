import {
  act, fireEvent, render, screen,
} from '@testing-library/react';
import { createStore, Provider } from 'jotai';
import { MemoryRouter } from 'react-router-dom';
import {
  afterEach, describe, expect, it, vi,
} from 'vitest';
import { currencyRatesAtom, currencyRatesLastErrorAtAtom, currencyRatesUpdatedAtAtom } from '@/atoms/currencyAtoms';
import { openedModalsAtom } from '@/atoms/modalAtoms';
import { changeLanguage } from '@/i18n';
import en from '@/locales/en.json';
import ru from '@/locales/ru.json';
import ar from '@/locales/ar.json';
import zh from '@/locales/zh.json';
import BuyAe from '../BuyAe';

const wallet = vi.hoisted(() => ({
  account: '', network: 'ae_mainnet', paid: false, unavailable: false,
}));

vi.mock('@/hooks/useAeSdk', () => ({
  useAeSdk: () => ({ activeAccount: wallet.account, activeNetwork: { networkId: wallet.network } }),
}));
vi.mock('@/hooks/useXPostingReward', () => ({
  useXPostingReward: () => ({
    status: { min_followers_required: 200, onboarding_amount_ae: 25 },
    isOnboardingPaid: wallet.paid,
    statusUnavailable: wallet.unavailable,
  }),
}));
vi.mock('@/components/ConnectWalletButton', () => ({
  ConnectWalletButton: () => <button type="button">Connect wallet</button>,
}));

function showPage(hash = '') {
  const store = createStore();
  render(
    <Provider store={store}>
      <MemoryRouter initialEntries={[`/get-ae${hash}`]}>
        <BuyAe />
      </MemoryRouter>
    </Provider>,
  );
  return store;
}
const link = (name: string) => screen.getByRole('link', { name });
const button = (name: string) => screen.getByRole('button', { name });

afterEach(async () => {
  wallet.account = '';
  wallet.network = 'ae_mainnet';
  wallet.paid = false;
  wallet.unavailable = false;
  await changeLanguage('en');
});

describe('Get AE', () => {
  it('starts with earning and routes to the right post and reward flows', () => {
    showPage();
    expect(link('Earn AE')).toHaveAttribute('aria-current', 'location');
    expect(link('Post on X')).toHaveAttribute('href', '/trends/invite?tab=x');
    expect(screen.getByText(/200\+ followers/)).toHaveTextContent('25 AE');
    expect(link('Get tips from fans')).toHaveAttribute('href', '/?post=new');
    expect(link('Invite friends')).toHaveAttribute('href', '/trends/invite');
  });

  it('does not offer another welcome reward once paid', () => {
    wallet.paid = true;
    showPage();
    expect(screen.getByText(en.buyAe.morePosts)).toBeInTheDocument();
    expect(screen.queryByText(/qualify for 25 AE/)).not.toBeInTheDocument();
  });

  it('avoids showing a welcome offer when reward status is unavailable', () => {
    wallet.unavailable = true;
    showPage();
    expect(screen.getByText(en.buyAe.postCheck)).toBeVisible();
    expect(screen.queryByText(/qualify for 25 AE/)).not.toBeInTheDocument();
  });

  it('calculates AE values without linking to hashtag sales or requesting a wallet', () => {
    const store = showPage();
    act(() => {
      store.set(currencyRatesAtom, { usd: 0.003 });
      store.set(currencyRatesUpdatedAtAtom, 100);
    });
    expect(screen.queryByText(/#MUSIC|hashtag|token/i)).not.toBeInTheDocument();
    fireEvent.click(button('100'));
    expect(screen.getByText('≈ 0.3 USD')).toBeVisible();
    const amount = screen.getByLabelText(en.buyAe.amount);
    fireEvent.change(amount, { target: { value: '2,5' } });
    expect(screen.getByText('≈ 0.0075 USD')).toBeVisible();
    fireEvent.change(amount, { target: { value: '' } });
    expect(screen.queryByText('≈ 0.0075 USD')).toBeNull();
    expect(store.get(openedModalsAtom)).toHaveLength(0);
  });

  it('only shows estimates while the latest poll succeeded', () => {
    const store = showPage();
    act(() => { store.set(currencyRatesAtom, { usd: 0.003 }); });
    expect(screen.queryAllByText(/≈/)).toHaveLength(0);
    act(() => { store.set(currencyRatesUpdatedAtAtom, 100); });
    expect(screen.getByText('≈ 0.003 USD')).toBeInTheDocument();
    expect(screen.getByText('≈ 0.03 USD')).toBeInTheDocument();
    act(() => { store.set(currencyRatesLastErrorAtAtom, 101); });
    expect(screen.queryAllByText(/≈/)).toHaveLength(0);
  });

  it('explains the external market and leads to wallet setup', () => {
    showPage();
    fireEvent.click(link('Buy AE'));
    expect(link('Open Gate · AE/USDT')).toHaveAttribute('href', 'https://www.gate.com/trade/AE_USDT');
    expect(link('Open Gate · AE/USDT')).toHaveAttribute('rel', 'noopener noreferrer');
    fireEvent.click(link('Find my AE address'));
    expect(link('Receive AE')).toHaveAttribute('aria-current', 'location');
    expect(button('Connect wallet')).toBeVisible();
    expect(screen.getByText(en.buyAe.inviteText)).toBeVisible();
  });

  it('opens the existing receive modal for the active account on request', () => {
    wallet.account = 'ak_example';
    const store = showPage('#receive-ae');
    expect(screen.getByText(wallet.account)).toBeInTheDocument();
    expect(store.get(openedModalsAtom)).toHaveLength(0);
    fireEvent.click(button(en.buyAe.showAddress));
    expect(store.get(openedModalsAtom)[0]).toMatchObject({ name: 'receive', props: { address: wallet.account } });
  });

  it('prevents real exchange or deposit instructions on a test network', () => {
    wallet.network = 'ae_uat';
    showPage('#buy-ae');
    expect(screen.getByRole('status', { name: '' })).toHaveTextContent(en.buyAe.testnet);
    expect(screen.queryByText(en.buyAe.market)).not.toBeInTheDocument();
    fireEvent.click(link('Receive AE'));
    expect(screen.queryByText(en.buyAe.walletText)).not.toBeInTheDocument();
    expect(screen.getByRole('status', { name: '' })).toHaveTextContent(en.buyAe.testnet);
  });

  it.each(['zh', 'ar', 'ru'] as const)('localizes the guide in %s', async (language) => {
    await changeLanguage(language);
    const { buyAe } = { zh, ar, ru }[language];
    showPage();
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(buyAe.title);
    expect(screen.getByRole('heading', { name: buyAe.calculator })).toBeVisible();
    fireEvent.click(link(buyAe.buy));
    expect(screen.getByText(buyAe.checkText)).toBeVisible();
  });
});
