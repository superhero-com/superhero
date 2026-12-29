import { CatalogImage } from '@/features/profile-images/CatalogImage';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ArrowRight, FileText } from 'lucide-react';
import { ArticleAuthor, useArticleAuthorName, useArticleEditedLabel } from './article-byline';
import { articlePath } from './article-link';
import type { Article } from './types';
import './articles.css';

type Props = {
  article: Article;
  /** Heading level for the title, so lists keep a correct outline. */
  headingLevel?: 2 | 3;
};

/** Full-width article card: cover, title, excerpt, writer, read time and a Read button. */
export const ArticlePreviewLarge = ({ article, headingLevel = 2 }: Props) => {
  const emptyCover = <span className="article-card__cover article-card__cover--empty"><FileText size={40} /></span>;
  const { t, i18n } = useTranslation('social');
  const author = useArticleAuthorName(article);
  const edited = useArticleEditedLabel(article);
  const readTime = article.readingMinutes
    ? t('articles.readTime', { count: article.readingMinutes })
    : t('articles.freeToRead');
  const Heading = `h${headingLevel}` as const;
  const date = new Date(article.publishedAt);
  return (
    <Link
      to={articlePath(article.id)}
      className="article-card article-card--large"
      aria-label={[t('articles.openArticle', { title: article.title, author, readTime }), edited].filter(Boolean).join('. ')}
      data-testid="article-preview-large"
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
          {!Number.isNaN(date.getTime()) && (
            <>
              <span aria-hidden="true">·</span>
              <time dateTime={article.publishedAt}>
                {date.toLocaleDateString(i18n.resolvedLanguage, { day: 'numeric', month: 'short', year: 'numeric' })}
              </time>
            </>
          )}
          {edited && (
            <>
              <span aria-hidden="true">·</span>
              <time dateTime={article.updatedAt}>{edited}</time>
            </>
          )}
        </span>
        <Heading className="article-card__title" dir="auto">{article.title}</Heading>
        {article.excerpt && article.excerpt.trim() !== article.title.trim() && <span className="article-card__excerpt" dir="auto">{article.excerpt}</span>}
        <span className="article-card__tip-note">{t('articles.cardTipNote')}</span>
        <span className="article-card__footer">
          <ArticleAuthor article={article} size={24} />
          <span className="article-card__cta" aria-hidden="true">
            {t('articles.read')}
            <ArrowRight />
          </span>
        </span>
      </span>
    </Link>
  );
};
