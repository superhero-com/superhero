import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import {
  describe, expect, it, vi,
} from 'vitest';
import Accounts from '@/views/Trendminer/Accounts';
import FAQ from '@/views/FAQ';
import Landing from '@/views/Landing';
import { SuperheroApi } from '@/api/backend';

vi.mock('@/components/AddressAvatar', () => ({ default: () => null }));

describe('Discovery pages', () => {
  it('shows real account links and fetches the next page', async () => {
    const list = vi.spyOn(SuperheroApi, 'listAccounts');
    list.mockImplementation(async ({ page = 1 } = {}) => ({
      items: [{ address: `ak_${page}`, chain_name: `hero${page}.chain`, total_volume: 100 }],
      meta: { totalPages: 2 },
    }));
    try {
      render(
        <QueryClientProvider client={new QueryClient()}>
          <MemoryRouter><Accounts /></MemoryRouter>
        </QueryClientProvider>,
      );
      expect((await screen.findByText('hero1.chain')).closest('a')).toHaveAttribute('href', '/users/ak_1');
      expect(screen.getByText('Open account').closest('a')).toHaveAttribute('href', '/trends/accounts/ak_1');
      fireEvent.click(screen.getByText('Load more'));
      expect(await screen.findByText('hero2.chain')).toBeVisible();
      expect(screen.getByText('hero1.chain')).toBeVisible();
      expect(screen.queryByText('Load more')).toBeNull();
    } finally { list.mockRestore(); }
  });

  it('links the funding story directly to the music community', () => {
    render(<MemoryRouter><Landing /></MemoryRouter>);
    fireEvent.click(screen.getByRole('button', { name: 'Fund a gig' }));
    expect(screen.getByRole('link', { name: 'Visit #MUSIC' })).toHaveAttribute('href', '/trends/tokens/MUSIC');
  });

  it('finds help by answer and can clear an empty search', () => {
    render(<MemoryRouter><FAQ /></MemoryRouter>);
    const search = screen.getByRole('searchbox');
    fireEvent.change(search, { target: { value: '100%' } });
    fireEvent.click(screen.getByText(/Does a tip go/));
    expect(screen.getByText(/artist gets 100%/)).toBeVisible();
    fireEvent.change(search, { target: { value: 'nomatch' } });
    expect(screen.getByRole('status')).toHaveTextContent('No matching questions');
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect(screen.getByText('What can I do here?')).toBeVisible();
  });
});
