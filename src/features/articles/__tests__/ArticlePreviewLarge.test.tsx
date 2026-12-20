import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import {
  beforeEach, describe, expect, it, vi,
} from 'vitest';
import { changeLanguage } from '@/i18n';
import { ArticlePreviewLarge } from '../ArticlePreviewLarge';
import type { Article } from '../types';

vi.mock('@/components/AddressAvatar', () => ({ default: () => <span data-testid="avatar" /> }));
vi.mock('@/hooks/useChainName', () => ({ useChainName: () => ({ chainName: 'writer.chain' }) }));

const article: Article = {
  id: 'market-token-month-one',
  title: 'What we learned running a token for our food market',
  excerpt: 'Here is what worked in the first month.',
  coverUrl: 'https://media.example/market.webp',
  authorAddress: 'ak_2tiKUfTBQM2pDfZy7wvKamUa9uG9bF2Amhp3utLPTxVvLtsb8T',
  publishedAt: '2026-12-05T16:10:00.000Z',
  readingMinutes: 1,
};

beforeEach(() => { changeLanguage('en'); });

describe('ArticlePreviewLarge', () => {
  it('renders a heading, excerpt, date, read time and a Read call to action inside one link', () => {
    const { container } = render(
      <MemoryRouter><ArticlePreviewLarge article={article} /></MemoryRouter>,
    );
    const link = screen.getByRole('link', { name: /^Read “What we learned/ });
    expect(link).toHaveAttribute('href', '/articles/market-token-month-one');
    expect(screen.getByRole('heading', { level: 2, name: article.title })).toBeInTheDocument();
    expect(screen.getByText('Here is what worked in the first month.')).toBeInTheDocument();
    expect(screen.getByText('1 min read')).toBeInTheDocument();
    expect(container.querySelector('time')).toHaveAttribute('dateTime', article.publishedAt);
    expect(screen.getByText('Read')).toBeInTheDocument();
    expect(screen.getByText('Tips go straight to the writer\'s wallet.')).toBeInTheDocument();
    expect(container.querySelector('.article-card--large img')).toHaveAttribute('src', article.coverUrl);
    expect(container.querySelectorAll('a, button')).toHaveLength(1);
  });

  it('can use an h3 when it sits under another section heading', () => {
    render(<MemoryRouter><ArticlePreviewLarge article={article} headingLevel={3} /></MemoryRouter>);
    expect(screen.getByRole('heading', { level: 3 })).toHaveTextContent(article.title);
  });

  it('uses the language of the page for the read time', async () => {
    await changeLanguage('ru');
    const fiveMinutes = { ...article, readingMinutes: 5 };
    render(<MemoryRouter><ArticlePreviewLarge article={fiveMinutes} /></MemoryRouter>);
    expect(screen.getByText('5 мин чтения')).toBeInTheDocument();
    expect(screen.getByText('Читать')).toBeInTheDocument();
  });
});
