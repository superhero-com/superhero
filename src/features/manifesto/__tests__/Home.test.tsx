import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createStore, Provider } from 'jotai';
import { MemoryRouter } from 'react-router-dom';
import { render, fireEvent, screen } from '@testing-library/react';
import {
  beforeEach, describe, expect, it,
} from 'vitest';
import { changeLanguage } from '@/i18n';
import { contentSettingsOpenAtom } from '@/hooks/useContentSettings';
import Home from '../Home';

function mount() {
  const store = createStore();
  const client = new QueryClient();
  client.setQueryData(['TokensService.findByAddress', 'MUSIC'], {
    sale_address: 'ct_example', price: '0.000125', holders_count: 7, dao_balance: '76000000000000000000',
  });
  render(
    <QueryClientProvider client={client}>
      <Provider store={store}><MemoryRouter initialEntries={['/home']}><Home /></MemoryRouter></Provider>
    </QueryClientProvider>,
  );
  return store;
}

describe('Superhero manifesto', () => {
  beforeEach(async () => { await changeLanguage('en'); });

  it('leads into Feed, the composer, Shorts, and the existing settings dialog', () => {
    const store = mount();
    expect(screen.getByRole('link', { name: 'Open Feed' })).toHaveAttribute('href', '/');
    expect(screen.getByRole('link', { name: 'Write a post' })).toHaveAttribute('href', '/?post=new');
    expect(screen.getByRole('link', { name: 'Watch Shorts' })).toHaveAttribute('href', '/shorts');
    expect(screen.getByText('Your coins.')).toBeVisible();
    expect(screen.getByText(/100% of your tip/)).toHaveTextContent('network fee separately');
    fireEvent.click(screen.getByRole('button', { name: 'Tune your feed' }));
    expect(store.get(contentSettingsOpenAtom)).toBe(true);
  });

  it('connects a sale to its community page, fund, market and launch action', () => {
    mount();
    expect(screen.getByRole('link', { name: '#MUSIC' })).toHaveAttribute('href', '/trends/tokens/MUSIC');
    expect(screen.getByText('0.000125 AE')).toBeInTheDocument();
    expect(screen.getByText('76 AE')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'View community token sale' }))
      .toHaveAttribute('href', '/trends/tokens/MUSIC?openTrade=1');
    expect(screen.getByRole('link', { name: 'Open #MUSIC community fund' }))
      .toHaveAttribute('href', '/trends/dao/ct_example');
    expect(screen.getByRole('link', { name: 'Explore community token sales' }))
      .toHaveAttribute('href', '/trends/tokens');
    expect(screen.getByRole('link', { name: 'Launch your own' }))
      .toHaveAttribute('href', '/trends/create');
  });

  it('explains when to connect a wallet and where to read paid articles', () => {
    mount();
    fireEvent.click(screen.getByText('When do I need a wallet?'));
    expect(screen.getByText(/without signing in/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Get AE coins' })).toHaveAttribute('href', '/get-ae');
    fireEvent.click(screen.getByText('How can I support creators?'));
    expect(screen.getByRole('link', { name: 'Read Articles' })).toHaveAttribute('href', '/articles');
  });

  it('shows examples of community fund spending with a distinct route to the real funds', () => {
    mount();
    expect(screen.getByRole('figure')).toHaveTextContent('rooftop show');
    fireEvent.click(screen.getByRole('button', { name: 'A garden' }));
    expect(screen.getByRole('figure')).toHaveTextContent('seeds and tools');
    fireEvent.click(screen.getByRole('button', { name: 'A meetup' }));
    expect(screen.getByRole('figure')).toHaveTextContent('workshops');
    expect(screen.getByRole('button', { name: 'A garden' })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('link', { name: 'Explore community funds' })).toHaveAttribute('href', '/trends/daos');
  });

  it.each(['zh', 'ar', 'ru'] as const)('renders the cover, all three principles and the examples in %s', async (lang) => {
    await changeLanguage(lang);
    mount();
    expect(screen.getAllByRole('article')).toHaveLength(3);
    expect(screen.getByRole('main')).not.toHaveTextContent(/manifesto\.|homeSales\.|Own your keys|community funds|Hashtag token sales/);
    expect(screen.getByRole('figure')).not.toHaveTextContent('rooftop show');
    await changeLanguage('en');
  });
});
