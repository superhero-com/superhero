import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { PenLine } from 'lucide-react';
import { ArticlePreviewLarge } from './ArticlePreviewLarge';
import { useArticles } from './use-article';
import './articles.css';

const ArticlesList = () => {
  const { t } = useTranslation('social');
  const {
    data = [], isLoading, error, refetch,
  } = useArticles({ limit: 20 });
  return (
    <section className="articles-page" aria-labelledby="articles-heading">
      <header className="articles-page__head">
        <h1 id="articles-heading">{t('articles.title')}</h1>
        <p>{t('articles.subtitle')}</p>
        <Link className="article-reader__button article-reader__button--primary articles-page__write" to="/articles/new">
          <PenLine aria-hidden="true" />
          {t('articles.editor.write')}
        </Link>
      </header>
      {isLoading && <p role="status">{t('loading')}</p>}
      {error && (
        <div className="article-reader__status" role="alert">
          <h2>{t('articles.listErrorTitle')}</h2>
          <p>{t('articles.loadErrorText')}</p>
          <button type="button" className="article-reader__button" onClick={() => refetch()}>{t('retry')}</button>
        </div>
      )}
      {!isLoading && !error && !data.length && <p>{t('articles.empty')}</p>}
      <div className="articles-page__list">
        {data.map((article) => <ArticlePreviewLarge key={article.id} article={article} />)}
      </div>
    </section>
  );
};

export default ArticlesList;
