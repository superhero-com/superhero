import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import {
  beforeEach, describe, expect, it, vi,
} from 'vitest';
import { changeLanguage } from '@/i18n';
import { ArticlePreviewSmall } from '../ArticlePreviewSmall';
import type { Article } from '../types';

vi.mock('@/components/AddressAvatar', () => ({ default: () => <span data-testid="avatar" /> }));
vi.mock('@/hooks/useChainName', () => ({ useChainName: () => ({ chainName: 'writer.chain' }) }));

export const sampleArticle: Article = {
  id: 'free-to-read',
  title: 'Free to read, paid by tips',
  excerpt: 'The article is free to read. If it helped you, tip the writer.',
  body: 'Body',
  coverUrl: 'https://media.example/cover.webp',
  authorAddress: 'ak_2maRHR7dpLyGUe7YLXyVKEc116SJe4zpQCQNTmUvmFpJhd1gs3',
  publishedAt: '2026-12-07T09:30:00.000Z',
  readingMinutes: 4,
  postId: '1_v3',
};

const renderCard = (article: Article = sampleArticle, onParentClick = vi.fn()) => render(
  <MemoryRouter initialEntries={['/']}>
    <Routes>
      <Route
        path="/"
        element={(
          <div role="presentation" onClick={onParentClick}>
            <ArticlePreviewSmall article={article} />
          </div>
        )}
      />
      <Route path="/articles/:id" element={<p>reader page</p>} />
    </Routes>
  </MemoryRouter>,
);

beforeEach(() => { changeLanguage('en'); });

describe('ArticlePreviewSmall', () => {
  it('shows the cover, title, excerpt, writer and read time as one link to the reader', () => {
    const { container } = renderCard();
    const link = screen.getByRole('link', { name: 'Read “Free to read, paid by tips” by writer.chain, 4 min read' });
    expect(link).toHaveAttribute('href', '/articles/free-to-read');
    expect(screen.getByText('Free to read, paid by tips')).toBeInTheDocument();
    expect(screen.getByText(/tip the writer/)).toBeInTheDocument();
    expect(screen.getByText('writer.chain')).toBeInTheDocument();
    expect(screen.getByText('4 min read')).toBeInTheDocument();
    const cover = container.querySelector('img');
    expect(cover).toHaveAttribute('src', 'https://media.example/cover.webp');
    // Decorative: the link name already carries the title.
    expect(cover).toHaveAttribute('alt', '');
    expect(container.querySelectorAll('a')).toHaveLength(1);
  });

  it('replaces a broken cover without losing the reader link', () => {
    const { container } = renderCard();
    fireEvent.error(container.querySelector('img')!);
    expect(container.querySelector('.article-card__cover--empty')).toBeInTheDocument();
    expect(screen.getByRole('link')).toHaveAttribute('href', '/articles/free-to-read');
  });

  it('avoids repeating a headline and byline on the writer’s own post', () => {
    const article = { ...sampleArticle, excerpt: sampleArticle.title };
    const { rerender } = render(
      <MemoryRouter>
        <ArticlePreviewSmall article={article} postAuthor={article.authorAddress} />
      </MemoryRouter>,
    );
    expect(screen.getAllByText(article.title)).toHaveLength(1);
    expect(screen.queryByText('writer.chain')).toBeNull();
    expect(screen.getByRole('link')).toHaveAccessibleName(/by writer.chain/);
    rerender(
      <MemoryRouter>
        <ArticlePreviewSmall article={article} postAuthor="another-writer" />
      </MemoryRouter>,
    );
    expect(screen.getByText('writer.chain')).toBeInTheDocument();
  });

  it('says when the article was edited, also in the link name', () => {
    renderCard({ ...sampleArticle, edited: true, updatedAt: '2026-12-08T10:00:00.000Z' });
    expect(screen.getByText('Edited Dec 8, 2026')).toHaveAttribute('datetime', '2026-12-08T10:00:00.000Z');
    expect(screen.getByRole('link', {
      name: 'Read “Free to read, paid by tips” by writer.chain, 4 min read. Edited Dec 8, 2026',
    })).toBeInTheDocument();
  });

  it('shows no edit date on an article nobody edited', () => {
    renderCard({ ...sampleArticle, updatedAt: sampleArticle.publishedAt });
    expect(screen.queryByText(/Edited/)).not.toBeInTheDocument();
  });

  it('opens the reader without also opening the post around it', () => {
    const onParentClick = vi.fn();
    renderCard(sampleArticle, onParentClick);
    fireEvent.click(screen.getByRole('link'));
    expect(onParentClick).not.toHaveBeenCalled();
    expect(screen.getByText('reader page')).toBeInTheDocument();
  });

  it('falls back to an icon when there is no cover and to a short address without a name', async () => {
    vi.resetModules();
    vi.doMock('@/hooks/useChainName', () => ({ useChainName: () => ({ chainName: undefined }) }));
    const { ArticlePreviewSmall: Fresh } = await import('../ArticlePreviewSmall');
    const { container } = render(
      <MemoryRouter><Fresh article={{ ...sampleArticle, coverUrl: undefined, excerpt: '' }} /></MemoryRouter>,
    );
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('.article-card__excerpt')).toBeNull();
    expect(screen.getByRole('link').getAttribute('aria-label')).toMatch(/by ak_2ma/);
    vi.doUnmock('@/hooks/useChainName');
  });
});
