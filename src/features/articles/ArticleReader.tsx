import { useCallback, useState, type ComponentProps } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  ArrowLeft, Check, Leaf, Link2, MessageCircle,
} from 'lucide-react';
import AddressAvatar from '@/components/AddressAvatar';
import { IconDiamond } from '@/icons';
import { useModal } from '@/hooks/useModal';
import { Head } from '@/seo/Head';
import { copyToClipboard } from '@/utils/address';
import { safeHref } from '@/utils/safeHref';
import { buildTipPostPayload } from '@/features/social/utils/tips';
import { ArticleNotFoundError } from './api';
import { useArticleAuthorName } from './article-byline';
import { ARTICLE_ID_PATTERN, articlePath } from './article-link';
import { useArticle } from './use-article';
import type { Article } from './types';
import './articles.css';

const markdownComponents: ComponentProps<typeof ReactMarkdown>['components'] = {
  a: ({ href, children }) => {
    const safe = safeHref(href);
    if (!safe) return <span>{children}</span>;
    const external = /^https?:/i.test(safe);
    return (
      <a href={safe} {...(external ? { target: '_blank', rel: 'noopener noreferrer nofollow ugc' } : {})}>
        {children}
      </a>
    );
  },
  img: ({ src, alt }) => {
    const safe = typeof src === 'string' && /^https:/i.test(src) ? safeHref(src) : undefined;
    return safe ? <img src={safe} alt={alt ?? ''} loading="lazy" decoding="async" /> : null;
  },
};

const ArticleBody = ({ article }: { article: Article }) => {
  const { t, i18n } = useTranslation('social');
  const { openModal } = useModal();
  const author = useArticleAuthorName(article);
  const [copied, setCopied] = useState(false);
  const readTime = t('articles.readTime', { count: article.readingMinutes });
  const date = new Date(article.publishedAt);

  const tip = useCallback(() => {
    openModal({
      name: 'tip',
      props: article.postId
        ? { toAddress: article.authorAddress, payload: buildTipPostPayload(article.postId) }
        : { toAddress: article.authorAddress },
    });
  }, [openModal, article.authorAddress, article.postId]);

  const copy = useCallback(async () => {
    const ok = await copyToClipboard(`${window.location.origin}${articlePath(article.id)}`);
    if (!ok) return;
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2000);
  }, [article.id]);

  return (
    <article className="article-reader__sheet" lang={article.language}>
      <Head
        title={`${article.title} – Superhero`}
        description={article.excerpt}
        canonicalPath={articlePath(article.id)}
        ogImage={/^https:/i.test(article.coverUrl ?? '') ? article.coverUrl : undefined}
        jsonLd={{
          '@context': 'https://schema.org',
          '@type': 'Article',
          headline: article.title,
          description: article.excerpt,
          datePublished: article.publishedAt,
          author: { '@type': 'Person', name: author, identifier: article.authorAddress },
        }}
      />
      {article.coverUrl && <img className="article-reader__cover" src={article.coverUrl} alt="" />}
      <div className="article-reader__inner">
        <h1 className="article-reader__title" dir="auto">{article.title}</h1>
        <div className="article-reader__byline">
          <Link to={`/users/${article.authorAddress}`}>
            <AddressAvatar address={article.authorAddress} size={32} />
            <bdi>{author}</bdi>
          </Link>
          <span className="article-reader__meta">
            {!Number.isNaN(date.getTime()) && (
              <time dateTime={article.publishedAt}>
                {date.toLocaleDateString(i18n.resolvedLanguage, { day: 'numeric', month: 'long', year: 'numeric' })}
              </time>
            )}
            <span>{readTime}</span>
            <span className="article-reader__free">
              <Leaf aria-hidden="true" />
              {t('articles.freeToRead')}
            </span>
          </span>
        </div>
        <div className="article-reader__body" dir="auto">
          <ReactMarkdown remarkPlugins={[remarkGfm]} components={markdownComponents} skipHtml>
            {article.body || article.excerpt}
          </ReactMarkdown>
        </div>
        <p className="article-reader__tip-note">{t('articles.tipNote')}</p>
        <div className="article-reader__actions">
          <button type="button" className="article-reader__button article-reader__button--primary" onClick={tip}>
            <IconDiamond aria-hidden="true" />
            {t('articles.tipWriter')}
          </button>
          {article.postId && (
            <Link className="article-reader__button" to={`/post/${String(article.postId).replace(/_v3$/, '')}`}>
              <MessageCircle aria-hidden="true" />
              {t('articles.discuss')}
            </Link>
          )}
          <button type="button" className="article-reader__button" onClick={copy} aria-live="polite">
            {copied ? <Check aria-hidden="true" /> : <Link2 aria-hidden="true" />}
            {copied ? t('articles.linkCopied') : t('copyLink')}
          </button>
        </div>
      </div>
    </article>
  );
};

type StatusProps = { title: string; text: string; onRetry?: () => void };

const ReaderStatus = ({ title, text, onRetry }: StatusProps) => {
  const { t } = useTranslation('social');
  return (
    <div className="article-reader__status" role={onRetry ? 'alert' : undefined}>
      <h1>{title}</h1>
      <p>{text}</p>
      {onRetry ? (
        <button type="button" className="article-reader__button" onClick={onRetry}>{t('retry')}</button>
      ) : (
        <Link className="article-reader__button" to="/articles">{t('articles.allArticles')}</Link>
      )}
    </div>
  );
};

const ArticleReader = () => {
  const { id = '' } = useParams();
  const { t } = useTranslation(['social', 'common']);
  const navigate = useNavigate();
  const validId = ARTICLE_ID_PATTERN.test(id);
  const {
    data, isLoading, error, refetch,
  } = useArticle(validId ? id : null);
  const missing = !validId || error instanceof ArticleNotFoundError;

  return (
    <div className="article-reader">
      <nav className="article-reader__nav" aria-label={t('social:articles.label')}>
        <button
          type="button"
          className="article-reader__button article-reader__button--ghost article-reader__back"
          onClick={() => (window.history.length > 1 ? navigate(-1) : navigate('/articles'))}
        >
          <ArrowLeft aria-hidden="true" />
          {t('common:labels.back')}
        </button>
        <Link className="article-reader__button article-reader__button--ghost" to="/articles">
          {t('social:articles.allArticles')}
        </Link>
      </nav>
      {isLoading && (
        <div className="article-reader__sheet" role="status" aria-label={t('social:articles.loading')}>
          <div className="article-reader__cover" />
          <div className="article-reader__skeleton">
            <span className="article-card__bone" style={{ width: '70%', height: 24 }} />
            <span className="article-card__bone" style={{ width: '40%' }} />
            <span className="article-card__bone" />
            <span className="article-card__bone" />
          </div>
        </div>
      )}
      {missing && <ReaderStatus title={t('social:articles.notFoundTitle')} text={t('social:articles.notFoundText')} />}
      {!missing && error && (
        <ReaderStatus title={t('social:articles.loadErrorTitle')} text={t('social:articles.loadErrorText')} onRetry={() => refetch()} />
      )}
      {data && <ArticleBody article={data} />}
    </div>
  );
};

export default ArticleReader;
