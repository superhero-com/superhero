import { useEffect } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ArrowLeft, Newspaper, Plus } from 'lucide-react';
import { ArticlePreviewLarge } from './ArticlePreviewLarge';
import { useArticles } from './use-article';
import './articles.css';

const ArticlesList = () => {
  const { t } = useTranslation(['social', 'common']);
  const {
    data = [], isLoading, error, refetch, fetchNextPage, hasNextPage,
    isFetchingNextPage, isFetchNextPageError,
  } = useArticles({ limit: 20 });
  useEffect(() => { window.scrollTo(0, 0); }, []);
  return (
    <section className="articles-page" aria-labelledby="articles-heading">
      {/* Same toolbar as Shorts: title on the left, Create on the right. */}
      <header className="articles-page__toolbar">
        <div className="articles-page__title">
          <Link to="/" className="articles-page__back" aria-label={t('common:labels.back')}>
            <ArrowLeft aria-hidden="true" />
          </Link>
          <Newspaper className="articles-page__icon" aria-hidden="true" />
          <h1 id="articles-heading">{t('social:articles.title')}</h1>
        </div>
        <Link className="articles-page__create" to="/articles/new" aria-label={t('social:articles.editor.newTitle')}>
          <Plus aria-hidden="true" />
          <span>{t('social:articles.editor.create')}</span>
        </Link>
      </header>
      <p className="articles-page__subtitle">{t('social:articles.subtitle')}</p>
      {isLoading && <p role="status">{t('social:loading')}</p>}
      {error && !isFetchNextPageError && (
        <div className="article-reader__status" role="alert">
          <h2>{t('social:articles.listErrorTitle')}</h2>
          <p>{t('social:articles.loadErrorText')}</p>
          <button type="button" className="article-reader__button" onClick={() => refetch()}>{t('social:retry')}</button>
        </div>
      )}
      {!isLoading && !error && !hasNextPage && !data.length && <p>{t('social:articles.empty')}</p>}
      <div className="articles-page__list">
        {data.map((article) => <ArticlePreviewLarge key={article.id} article={article} />)}
        {isFetchNextPageError && <p role="alert">{t('social:articles.loadErrorText')}</p>}
        {hasNextPage && (
          <button
            type="button"
            className="article-reader__button"
            disabled={isFetchingNextPage}
            aria-busy={isFetchingNextPage}
            onClick={() => fetchNextPage()}
          >
            {isFetchingNextPage && t('social:loading')}
            {!isFetchingNextPage && t(isFetchNextPageError ? 'social:retry' : 'social:loadMore')}
          </button>
        )}
      </div>
    </section>
  );
};

export default ArticlesList;
