import {
  useCallback, useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode,
} from 'react';
import {
  Link, useNavigate, useParams,
} from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft, Check, CircleAlert, ExternalLink, Link2, LoaderCircle, PenLine, Send, Trash2,
} from 'lucide-react';
import {
  Dialog, DialogContent, DialogDescription, DialogTitle,
} from '@/components/ui/dialog';
import { ConnectWalletButton } from '@/components/ConnectWalletButton';
import { useAeSdk } from '@/hooks/useAeSdk';
import { Head } from '@/seo/Head';
import { copyToClipboard } from '@/utils/address';
import { pinSigner } from '@/utils/pinSigner';
import {
  ArticleNotFoundError, createArticle, deleteArticle, updateArticle,
} from './api';
import { ArticleMarkdown } from './article-markdown';
import { ARTICLE_ID_PATTERN, articlePath } from './article-link';
import { ArticlePreviewLarge } from './ArticlePreviewLarge';
import { CoverField } from './CoverField';
import {
  TITLE_MAX, validateArticle, wordCount, type EditorErrors, type EditorIntent,
} from './editor-rules';
import { readingMinutes } from './reading-time';
import { articleShareText, shareArticlePost } from './share-post';
import { useArticle } from './use-article';
import { useArticleSession } from './use-article-session';
import type { Article } from './types';
import './articles.css';
import './article-editor.css';

type Step = 'saving' | 'sharing' | 'deleting';

const EditorStatus = ({
  icon, title, text, children,
}: {
  icon?: ReactNode; title: string; text: string; children?: ReactNode;
}) => (
  <div className="article-reader__status article-editor__status">
    {icon}
    <h2>{title}</h2>
    <p>{text}</p>
    {children}
  </div>
);

const Published = ({ article }: { article: Article }) => {
  const { t } = useTranslation('social');
  const [copied, setCopied] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    window.scrollTo(0, 0);
    heading.current?.focus({ preventScroll: true });
  }, []);
  const copy = async () => {
    if (!await copyToClipboard(`${window.location.origin}${articlePath(article.id)}`)) return;
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2000);
  };
  return (
    <section className="article-editor__done" aria-labelledby="article-published-heading">
      <div className="article-editor__done-head">
        <span className="article-editor__done-icon" aria-hidden="true"><Check /></span>
        <div>
          <h2 id="article-published-heading" ref={heading} tabIndex={-1}>{t('articles.editor.publishedTitle')}</h2>
          <p>{t(article.postId ? 'articles.editor.publishedText' : 'articles.editor.publishedNoPost')}</p>
        </div>
      </div>
      <div className="article-reader__actions">
        <Link className="article-reader__button article-reader__button--primary" to={articlePath(article.id)}>
          <ExternalLink aria-hidden="true" />
          {t('articles.editor.viewArticle')}
        </Link>
        {article.postId && (
          <Link className="article-reader__button" to={`/post/${String(article.postId).replace(/_v3$/, '')}`}>
            {t('articles.editor.viewPost')}
          </Link>
        )}
        <button type="button" className="article-reader__button" onClick={copy} aria-live="polite">
          {copied ? <Check aria-hidden="true" /> : <Link2 aria-hidden="true" />}
          {copied ? t('articles.linkCopied') : t('copyLink')}
        </button>
      </div>
      <ArticlePreviewLarge article={article} headingLevel={3} />
    </section>
  );
};

const ConfirmDialog = ({
  title, text, confirm, destructive, busy, onConfirm, onCancel,
}: {
  title: string; text: string; confirm: string; destructive?: boolean; busy: boolean;
  onConfirm: () => void; onCancel: () => void;
}) => {
  const { t } = useTranslation('common');
  return (
    <Dialog open onOpenChange={(open) => { if (!open && !busy) onCancel(); }}>
      <DialogContent hideClose={busy} className="article-editor__dialog w-[calc(100vw-2rem)] max-w-[440px] gap-0 rounded-2xl border-white/10 bg-[var(--background-color)] p-0 text-white">
        <div className="px-5 pb-2 pt-5 pe-12">
          <DialogTitle className="text-lg font-semibold">{title}</DialogTitle>
        </div>
        <DialogDescription className="px-5 pb-5 text-sm leading-6 text-white/70">{text}</DialogDescription>
        <div className="article-editor__dialog-actions border-t border-white/10 px-5 py-4">
          <button type="button" className="article-reader__button" disabled={busy} onClick={onCancel}>{t('buttons.cancel')}</button>
          <button
            type="button"
            className={`article-reader__button ${destructive ? 'article-editor__danger' : 'article-reader__button--primary'}`}
            disabled={busy}
            onClick={onConfirm}
          >
            {busy && <LoaderCircle className="article-editor__spin" aria-hidden />}
            {confirm}
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
};

type FormProps = { initial?: Article; author: string };

export const ArticleEditorForm = ({ initial, author }: FormProps) => {
  const { t } = useTranslation(['social', 'common']);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { sdk, isActiveAccount } = useAeSdk();
  const { authenticate } = useArticleSession();
  const id = useId();
  const titleRef = useRef<HTMLTextAreaElement>(null);
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const [article, setArticle] = useState<Article | undefined>(initial);
  const [title, setTitle] = useState(initial?.title ?? '');
  const [body, setBody] = useState(initial?.body ?? '');
  const [cover, setCover] = useState<string | null>(initial?.coverUrl ?? null);
  const [coverBusy, setCoverBusy] = useState(false);
  const [tab, setTab] = useState<'write' | 'preview'>('write');
  const [errors, setErrors] = useState<EditorErrors>({});
  const [step, setStep] = useState<Step>();
  const [failure, setFailure] = useState('');
  const [notice, setNotice] = useState('');
  const [confirm, setConfirm] = useState<'publish' | 'delete'>();
  const [done, setDone] = useState<Article>();

  const published = article?.status === 'published';
  const busy = !!step;
  const minutes = readingMinutes(body);
  const words = body.trim() ? wordCount(body) : 0;

  const check = (intent: EditorIntent) => {
    const next = validateArticle({ title, body }, intent);
    setErrors(next);
    if (next.title) titleRef.current?.focus();
    else if (next.body) { setTab('write'); window.setTimeout(() => bodyRef.current?.focus(), 0); }
    return !next.title && !next.body;
  };

  const save = useCallback(async (intent: EditorIntent) => {
    setFailure(''); setNotice('');
    setStep('saving');
    let saved = article;
    const firstPublish = intent === 'publish' && !published;
    try {
      const session = await authenticate();
      // Before the article goes live, which it should not without a wallet to sign its post. After
      // the sign-in, as a switch or sign-out during it closes this form, but does not stop it.
      const signer = firstPublish ? pinSigner(sdk, author, isActiveAccount) : undefined;
      const input = {
        title: title.trim(),
        body,
        cover_url: cover,
        status: intent === 'publish' || published ? 'published' as const : 'draft' as const,
      };
      saved = saved
        ? await updateArticle(saved.id, input, session.token, author)
        : await createArticle(input, session.token, author);
      setArticle(saved);
      queryClient.invalidateQueries({ queryKey: ['articles'] });
      queryClient.setQueryData(['article', saved.id], saved);
      // Only the first publish makes the sharing post; later saves just update the article.
      if (firstPublish && !saved.postId) {
        setStep('sharing');
        const { postId } = await shareArticlePost(signer, articleShareText(saved.title, saved.id));
        saved = await updateArticle(saved.id, { post_id: postId }, session.token, author);
        setArticle(saved);
        queryClient.setQueryData(['article', saved.id], saved);
      }
      if (firstPublish) {
        setDone(saved);
      } else {
        setNotice(t(published ? 'articles.editor.changesSaved' : 'articles.editor.draftSaved'));
        if (!initial) navigate(`${articlePath(saved.id)}/edit`, { replace: true });
      }
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : '';
      const sharedFailed = firstPublish && saved?.status === 'published' && !saved.postId;
      setFailure(sharedFailed ? t('articles.editor.shareError') : t('articles.editor.saveError', { message }));
    } finally {
      setStep(undefined);
      setConfirm(undefined);
    }
  }, [
    article, authenticate, author, body, cover, initial, isActiveAccount,
    navigate, published, queryClient, sdk, t, title,
  ]);

  const remove = async () => {
    if (!article) return;
    setFailure('');
    setStep('deleting');
    try {
      const session = await authenticate();
      await deleteArticle(article.id, session.token);
      queryClient.invalidateQueries({ queryKey: ['articles'] });
      queryClient.removeQueries({ queryKey: ['article', article.id] });
      navigate('/articles', { replace: true });
    } catch (cause) {
      setFailure(t('articles.editor.deleteError', { message: cause instanceof Error ? cause.message : '' }));
      setStep(undefined);
      setConfirm(undefined);
    }
  };

  if (done) return <Published article={done} />;

  const onTabKey = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const next = tab === 'write' ? 'preview' : 'write';
    setTab(next);
    document.getElementById(`${id}-tab-${next}`)?.focus();
  };

  const titleCountId = `${id}-title-count`;
  const titleErrorId = `${id}-title-error`;
  const bodyHintId = `${id}-body-hint`;
  const bodyErrorId = `${id}-body-error`;
  const stepText = step && t(`articles.editor.step_${step}`);

  return (
    <form
      className="article-editor__form"
      noValidate
      aria-busy={busy}
      onSubmit={(event) => {
        event.preventDefault();
        if (coverBusy || busy) return;
        if (published) { if (check('publish')) save('publish'); return; }
        if (check('publish')) setConfirm('publish');
      }}
    >
      <div className="article-reader__sheet article-editor__sheet">
        <CoverField value={cover} onChange={setCover} onBusyChange={setCoverBusy} disabled={busy} />

        <div className="article-editor__field">
          <div className="article-editor__label-row">
            <label htmlFor={`${id}-title`} className="article-editor__label">{t('articles.editor.titleLabel')}</label>
            <span id={titleCountId} className={`article-editor__count${title.length > TITLE_MAX - 10 ? ' is-near' : ''}`}>
              {t('articles.editor.titleCount', { count: title.length, max: TITLE_MAX })}
            </span>
          </div>
          <textarea
            ref={titleRef}
            id={`${id}-title`}
            className="article-editor__title-input"
            dir="auto"
            rows={1}
            value={title}
            maxLength={TITLE_MAX}
            placeholder={t('articles.editor.titlePlaceholder')}
            aria-invalid={!!errors.title}
            aria-describedby={[titleCountId, errors.title ? titleErrorId : ''].filter(Boolean).join(' ')}
            disabled={busy}
            onKeyDown={(event) => { if (event.key === 'Enter') event.preventDefault(); }}
            onChange={(event) => { setTitle(event.target.value.replace(/\s*\n+\s*/g, ' ')); if (errors.title) setErrors({ ...errors, title: undefined }); }}
          />
          {errors.title && (
            <p id={titleErrorId} className="article-editor__error article-editor__error--block">
              <CircleAlert aria-hidden="true" />
              {t(errors.title, { max: TITLE_MAX })}
            </p>
          )}
        </div>

        <div className="article-editor__field">
          <div className="article-editor__label-row">
            <span className="article-editor__label" id={`${id}-body-label`}>{t('articles.editor.bodyLabel')}</span>
            <span className="article-editor__count" aria-live="polite">
              {words > 0 && `${t('articles.readTime', { count: minutes })} · `}
              {t('articles.editor.words', { count: words })}
            </span>
          </div>
          <div className="article-editor__tabs" role="tablist" aria-labelledby={`${id}-body-label`}>
            {(['write', 'preview'] as const).map((value) => (
              <button
                key={value}
                id={`${id}-tab-${value}`}
                type="button"
                role="tab"
                aria-selected={tab === value}
                aria-controls={`${id}-panel-${value}`}
                tabIndex={tab === value ? 0 : -1}
                className="article-editor__tab"
                onClick={() => setTab(value)}
                onKeyDown={onTabKey}
              >
                {t(`articles.editor.tab_${value}`)}
              </button>
            ))}
          </div>
          <div id={`${id}-panel-write`} role="tabpanel" aria-labelledby={`${id}-tab-write`} hidden={tab !== 'write'}>
            <textarea
              ref={bodyRef}
              className="article-editor__body-input"
              dir="auto"
              value={body}
              placeholder={t('articles.editor.bodyPlaceholder')}
              aria-labelledby={`${id}-body-label`}
              aria-invalid={!!errors.body}
              aria-describedby={[bodyHintId, errors.body ? bodyErrorId : ''].filter(Boolean).join(' ')}
              disabled={busy}
              onChange={(event) => {
                setBody(event.target.value);
                if (errors.body) setErrors({ ...errors, body: undefined });
              }}
            />
            <p id={bodyHintId} className="article-editor__hint">{t('articles.editor.bodyHint')}</p>
          </div>
          <div id={`${id}-panel-preview`} role="tabpanel" aria-labelledby={`${id}-tab-preview`} hidden={tab !== 'preview'} className="article-editor__preview">
            {cover && <img className="article-reader__cover" src={cover} alt="" />}
            <div className="article-editor__preview-inner">
              <h2 className="article-reader__title" dir="auto">{title.trim() || t('articles.editor.untitled')}</h2>
              <div className="article-reader__body" dir="auto">
                {body.trim()
                  ? <ArticleMarkdown>{body}</ArticleMarkdown>
                  : <p className="article-editor__hint">{t('articles.editor.previewEmpty')}</p>}
              </div>
            </div>
          </div>
          {errors.body && (
            <p id={bodyErrorId} className="article-editor__error article-editor__error--block">
              <CircleAlert aria-hidden="true" />
              {t(errors.body)}
            </p>
          )}
        </div>
      </div>

      <div className="article-editor__bar">
        {article && (
          <button type="button" className="article-reader__button article-editor__danger-ghost" disabled={busy} onClick={() => setConfirm('delete')}>
            <Trash2 aria-hidden="true" />
            {t('articles.editor.delete')}
          </button>
        )}
        <div className="article-editor__bar-status" role="status" aria-live="polite">
          {stepText && (
            <>
              <LoaderCircle className="article-editor__spin" aria-hidden />
              {stepText}
            </>
          )}
          {!stepText && coverBusy && t('articles.editor.waitForCover')}
          {!stepText && !coverBusy && notice && (
            <>
              <Check aria-hidden="true" />
              {notice}
            </>
          )}
        </div>
        <div className="article-editor__bar-actions">
          {!published && (
            <button
              type="button"
              className="article-reader__button"
              disabled={busy || coverBusy}
              onClick={() => { if (check('draft')) save('draft'); }}
            >
              {t('articles.editor.saveDraft')}
            </button>
          )}
          <button type="submit" className="article-reader__button article-reader__button--primary" disabled={busy || coverBusy}>
            {published ? <Check aria-hidden="true" /> : <Send aria-hidden="true" />}
            {t(published ? 'articles.editor.saveChanges' : 'articles.editor.publish')}
          </button>
        </div>
      </div>
      {failure && (
        <p className="article-editor__failure" role="alert">
          <CircleAlert aria-hidden="true" />
          {failure}
        </p>
      )}

      {confirm === 'publish' && (
        <ConfirmDialog
          title={t('articles.editor.publishConfirmTitle')}
          text={t('articles.editor.publishConfirmText')}
          confirm={step ? t(`articles.editor.step_${step}`) : t('articles.editor.publish')}
          busy={busy}
          onConfirm={() => save('publish')}
          onCancel={() => setConfirm(undefined)}
        />
      )}
      {confirm === 'delete' && (
        <ConfirmDialog
          title={t('articles.editor.deleteConfirmTitle')}
          text={t(article?.postId ? 'articles.editor.deleteConfirmText' : 'articles.editor.deleteConfirmTextNoPost')}
          confirm={step ? t('articles.editor.step_deleting') : t('articles.editor.deleteConfirm')}
          destructive
          busy={busy}
          onConfirm={remove}
          onCancel={() => setConfirm(undefined)}
        />
      )}
    </form>
  );
};

/** `/articles/new` and `/articles/:id/edit`: wallet check, owner check, then the form. */
const ArticleEditor = () => {
  const { id } = useParams();
  const { t } = useTranslation(['social', 'common']);
  const { activeAccount } = useAeSdk();
  const editing = id !== undefined;
  const validId = !editing || ARTICLE_ID_PATTERN.test(id);
  const query = useArticle(editing && validId ? id : null);
  const heading = editing ? t('articles.editor.editTitle') : t('articles.editor.newTitle');
  useEffect(() => { window.scrollTo(0, 0); }, [id]);

  let content: ReactNode;
  if (!activeAccount) {
    content = (
      <EditorStatus icon={<PenLine className="article-editor__status-icon" aria-hidden="true" />} title={t('articles.editor.connectTitle')} text={t('articles.editor.connectText')}>
        <ConnectWalletButton className="article-editor__connect sm:!bg-[#1161FE] sm:hover:!bg-[#0f55e0] sm:text-white" />
      </EditorStatus>
    );
  } else if (!validId || query.error instanceof ArticleNotFoundError) {
    content = (
      <EditorStatus title={t('articles.notFoundTitle')} text={t('articles.notFoundText')}>
        <Link className="article-reader__button" to="/articles">{t('articles.allArticles')}</Link>
      </EditorStatus>
    );
  } else if (editing && query.error) {
    content = (
      <EditorStatus title={t('articles.loadErrorTitle')} text={t('articles.loadErrorText')}>
        <button type="button" className="article-reader__button" onClick={() => query.refetch()}>{t('retry')}</button>
      </EditorStatus>
    );
  } else if (editing && !query.data) {
    content = <p role="status" className="article-editor__loading">{t('articles.loading')}</p>;
  } else if (query.data && query.data.authorAddress !== activeAccount) {
    content = (
      <EditorStatus title={t('articles.editor.notOwnerTitle')} text={t('articles.editor.notOwnerText')}>
        <Link className="article-reader__button" to={articlePath(query.data.id)}>{t('articles.editor.viewArticle')}</Link>
      </EditorStatus>
    );
  } else {
    content = <ArticleEditorForm key={activeAccount} initial={query.data} author={activeAccount} />;
  }

  return (
    <div className="article-reader article-editor">
      <Head title={`${heading} – Superhero`} noindex />
      <nav className="article-reader__nav" aria-label={t('articles.title')}>
        <Link className="article-reader__button article-reader__button--ghost article-reader__back" to={editing && query.data ? articlePath(query.data.id) : '/articles'}>
          <ArrowLeft aria-hidden="true" />
          {editing && query.data ? t('articles.editor.backToArticle') : t('articles.allArticles')}
        </Link>
      </nav>
      <header className="article-editor__head">
        <h1>{heading}</h1>
        {query.data?.status && (
          <span className={`article-editor__pill is-${query.data.status}`}>{t(`articles.editor.status_${query.data.status}`)}</span>
        )}
      </header>
      {content}
    </div>
  );
};

export default ArticleEditor;
