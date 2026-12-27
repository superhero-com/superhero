import { mentionsSexualViolence } from '@/features/social/preview-warning';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Save, Saved } from '@/features/manifesto/Saved';
import { ArrowLeft, PenLine } from 'lucide-react';
import { SUPPORTED_LANGUAGES } from '@/i18n';
import type { Article } from './types';
import { articleLanguage, useArticleDiscovery } from './article-discovery';
import { ArticlePreviewLarge } from './ArticlePreviewLarge';
import { useArticles } from './use-article';
import './articles.css';

const ArticleItem = ({ article }: { article: Article }) => {
  const { t } = useTranslation('common');
  const [shown, setShown] = useState(false);
  if (!shown && mentionsSexualViolence(`${article.title} ${article.excerpt || ''}`)) {
    return (
      <div className="ink-preview-warning">
        <span>{t('comic.warning')}</span>
        <button type="button" onClick={() => setShown(true)}>{t('comic.show')}</button>
      </div>
    );
  }
  return (
    <div className="ink-story">
      <ArticlePreviewLarge article={article} />
      <Save kind="articles" id={article.id} label={article.title} />
    </div>
  );
};

const ArticlesList = () => {
  const { t } = useTranslation(['social', 'common']);
  const { selected, setLanguage, positions } = useArticleDiscovery();
  const {
    data = [], isLoading, error, refetch, fetchNextPage, hasNextPage,
    isFetchingNextPage, isFetchNextPageError,
  } = useArticles({ limit: 20 }, positions);
  const visible = selected ? data.filter((article) => {
    const language = articleLanguage(article);
    return language === 'und' || language === selected;
  }) : data;
  useEffect(() => { window.scrollTo(0, 0); }, []);
  return (
    <section className="articles-page" aria-labelledby="articles-heading">
      <header className="ink-cover sh-ink articles-cover">
        <div className="ink-space" />
        <div className="ink-panel"><img alt="" src="/manifesto/writer.webp" /></div>
        <Link to="/" className="articles-page__back" aria-label={t('common:labels.back')}>
          <ArrowLeft aria-hidden="true" />
        </Link>
        <h1 className="ink-title" id="articles-heading">{t('social:articles.title')}</h1>
        <p>{t('common:comic.articleIntro')}</p>
        <Link className="ink-action" to="/articles/new">
          <PenLine size={16} aria-hidden="true" />
          {t('social:articles.editor.newTitle')}
        </Link>
      </header>
      <div className="ink-reading-mobile"><Saved kind="articles" /></div>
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
        {!isLoading && !error && selected && data.length > 0 && !visible.length && (
          <div className="article-reader__status" role="status">
            <p>
              {t('social:articles.noLanguageMatches', {
                language: SUPPORTED_LANGUAGES.find((item) => item.code === selected)?.label,
              })}
            </p>
            <button
              type="button"
              className="article-reader__button"
              onClick={() => setLanguage('all')}
            >
              {t('common:postLanguageFilter.showAll')}
            </button>
          </div>
        )}
        {visible.map((article) => <ArticleItem key={article.id} article={article} />)}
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
