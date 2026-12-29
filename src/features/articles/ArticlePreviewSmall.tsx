import { CatalogImage } from '@/features/profile-images/CatalogImage';
import { memo } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { FileText } from 'lucide-react';
import { ArticleAuthor, useArticleAuthorName, useArticleEditedLabel } from './article-byline';
import { articlePath } from './article-link';
import type { Article } from './types';
import './articles.css';

/** Compact article card shown inside a feed post. */
export const ArticlePreviewSmall = memo(({ article, postAuthor }: {
  article: Article;
  postAuthor?: string;
}) => {
  const emptyCover = <span className="article-card__cover article-card__cover--empty"><FileText size={22} /></span>;
  const showExcerpt = article.excerpt?.trim() && article.excerpt.trim() !== article.title.trim();
  const { t } = useTranslation('social');
  const author = useArticleAuthorName(article);
  const edited = useArticleEditedLabel(article);
  const readTime = article.readingMinutes
    ? t('articles.readTime', { count: article.readingMinutes })
    : t('articles.freeToRead');
  return (
    <Link
      to={articlePath(article.id)}
      className="article-card article-card--small"
      aria-label={[t('articles.openArticle', { title: article.title, author, readTime }), edited].filter(Boolean).join('. ')}
      data-testid="article-preview-small"
      onClick={(event) => event.stopPropagation()}
    >
      <span className="article-card__media" aria-hidden="true">
        {article.coverUrl ? (
          <CatalogImage fallback={emptyCover} className="article-card__cover" src={article.coverUrl} alt="" loading="lazy" decoding="async" />
        ) : (
          emptyCover
        )}
      </span>
      <span className="article-card__body">
        <span className="article-card__eyebrow">
          <span className="article-card__kind">
            <FileText aria-hidden="true" />
            {t('articles.label')}
          </span>
          <span aria-hidden="true">·</span>
          <span>{readTime}</span>
          {edited && (
            <>
              <span aria-hidden="true">·</span>
              <time dateTime={article.updatedAt}>{edited}</time>
            </>
          )}
        </span>
        <span className="article-card__title" dir="auto">{article.title}</span>
        {showExcerpt && <span className="article-card__excerpt" dir="auto">{article.excerpt}</span>}
        {postAuthor !== article.authorAddress && <ArticleAuthor article={article} size={18} />}
      </span>
    </Link>
  );
});

ArticlePreviewSmall.displayName = 'ArticlePreviewSmall';

export const ArticlePreviewSmallSkeleton = () => {
  const { t } = useTranslation('social');
  return (
    <div className="article-card article-card--small article-card--loading" role="status" aria-label={t('articles.loading')}>
      <span className="article-card__media"><span className="article-card__bone article-card__bone--media" /></span>
      <span className="article-card__body">
        <span className="article-card__bone" style={{ width: '30%' }} />
        <span className="article-card__bone" style={{ width: '85%', height: 14 }} />
        <span className="article-card__bone" style={{ width: '95%' }} />
        <span className="article-card__bone" style={{ width: '40%' }} />
      </span>
    </div>
  );
};
