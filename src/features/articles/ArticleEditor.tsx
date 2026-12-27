import { CatalogImage } from '@/features/profile-images/CatalogImage';
import {
  useCallback, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode,
} from 'react';
import { Link, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft, Check, CircleAlert, ExternalLink, ImagePlus, Link2, LoaderCircle, PenLine, Send,
} from 'lucide-react';
import {
  Dialog, DialogContent, DialogDescription, DialogTitle,
} from '@/components/ui/dialog';
import { ConnectWalletButton } from '@/components/ConnectWalletButton';
import { CONFIG } from '@/config';
import { useAeSdk } from '@/hooks/useAeSdk';
import { useSentCall } from '@/hooks/useSentCall';
import { SendOnceError } from '@/libs/sendOnce';
import { MediaAccessError } from '@/features/profile-images/media-access';
import { imageUrl } from '@/features/profile-images/api';
import { useImageSession } from '@/features/profile-images/useImageSession';
import { compressPostImage, POST_IMAGE_ACCEPT } from '@/features/social/utils/postImages';
import { Head } from '@/seo/Head';
import { copyToClipboard } from '@/utils/address';
import { AccountChangedError, pinSigner } from '@/utils/pinSigner';
import { cachePublication } from './cache-publication';
import {
  ArticleNotFoundError, fetchArticle, fetchArticlesConfig, fetchArticleSummary, pinArticleDocument,
} from './api';
import { ArticleMarkdown } from './article-markdown';
import { ARTICLE_ID_PATTERN, articlePath } from './article-link';
import { ArticlePreviewLarge } from './ArticlePreviewLarge';
import { CoverField } from './CoverField';
import { editorFailure, networkLabel, type PublishStage } from './editor-failure';
import { DownloadDraft, LiveEditorLink, LivePublisher } from './LivePublisher';
import { uploadArticleImage } from './cover-upload';
import {
  clearDraft, readDraft, sameText, writeDraft,
  type ArticleVersion, type DraftText, type ArticleDraft,
} from './drafts';
import {
  TITLE_MAX, validateArticle, wordCount, type EditorErrors, type EditorIntent,
} from './editor-rules';
import { readingMinutes } from './reading-time';
import {
  publishedArticle, sendArticle, sentArticleKey, type SentArticle,
} from './share-post';
import { useArticle, versionTime } from './use-article';
import type { Article } from './types';
import './articles.css';
import './article-editor.css';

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
          <p>{t('articles.editor.publishedText')}</p>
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
  title, text, confirm, busy, onConfirm, onCancel, onCloseAutoFocus,
}: {
  title: string; text: string; confirm: string; busy: boolean;
  onConfirm: () => void; onCancel: () => void; onCloseAutoFocus: (event: Event) => void;
}) => {
  const { t } = useTranslation('common');
  return (
    <Dialog open onOpenChange={(open) => { if (!open && !busy) onCancel(); }}>
      <DialogContent hideClose={busy} onCloseAutoFocus={onCloseAutoFocus} className="article-editor__dialog w-[calc(100vw-2rem)] max-w-[440px] gap-0 rounded-2xl border-white/10 bg-[var(--background-color)] p-0 text-white">
        <div className="px-5 pb-2 pt-5 pe-12">
          <DialogTitle className="text-lg font-semibold">{title}</DialogTitle>
        </div>
        <DialogDescription className="px-5 pb-5 text-sm leading-6 text-white/70">{text}</DialogDescription>
        <div className="article-editor__dialog-actions border-t border-white/10 px-5 py-4">
          <button type="button" className="article-reader__button" disabled={busy} onClick={onCancel}>{t('buttons.cancel')}</button>
          <button
            type="button"
            className="article-reader__button article-reader__button--primary"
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

const textOf = (article?: Article): DraftText => ({
  title: article?.title ?? '', body: article?.body ?? '', cover: article?.cover ?? null,
});

type Base = { version?: ArticleVersion; text?: DraftText };

const baseOf = (article?: Article): Base => ({
  version: article?.reference
    ? { reference: article.reference, time: versionTime(article) } : undefined,
  text: textOf(article),
});

/** The API can also answer with an older version, until it has indexed the latest edit. */
const isNewer = (article: Article, base?: ArticleVersion) => (
  article.reference !== base?.reference && !(base && versionTime(article) <= base.time)
);

const browserDraft = 'guest';

type FormProps = {
  initial?: Article;
  author: string;
  draftOwner?: string;
  fromGuest?: ArticleDraft;
  handoff?: React.MutableRefObject<ArticleDraft | null | undefined>;
};

export const ArticleEditorForm = ({
  initial, author, draftOwner = author, handoff, fromGuest,
}: FormProps) => {
  const guest = author === browserDraft;
  const guestBuffer = handoff;
  const { t, i18n } = useTranslation(['social', 'common']);
  const queryClient = useQueryClient();
  const { sdk, staticAeSdk, isActiveAccount } = useAeSdk();
  const imageSession = useImageSession('article');
  const {
    authenticate, current, invalidate, liveEditorOnly,
  } = imageSession;
  const id = useId();
  const titleRef = useRef<HTMLTextAreaElement>(null);
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const imageInput = useRef<HTMLInputElement>(null);
  const articleId = initial?.id;
  const [draft] = useState(() => {
    if (draftOwner === browserDraft && guestBuffer?.current !== undefined) {
      return guestBuffer.current;
    }
    return readDraft(draftOwner, articleId) ?? fromGuest ?? null;
  });
  const opened = draft ?? textOf(initial);
  const [title, setTitle] = useState(opened.title);
  const [body, setBody] = useState(opened.body);
  const [cover, setCover] = useState(opened.cover);
  // The published version the text started from. A draft can outlive its own, whose text is gone.
  const [base, setBase] = useState<Base>(() => (
    draft && draft.base?.reference !== initial?.reference
      ? { version: draft.base } : baseOf(initial)
  ));
  const [coverBusy, setCoverBusy] = useState(false);
  const [imageBusy, setImageBusy] = useState(false);
  const [tab, setTab] = useState<'write' | 'preview'>('write');
  const [errors, setErrors] = useState<EditorErrors>({});
  const [step, setStep] = useState<PublishStage>();
  const [storageFailed, setStorageFailed] = useState(false);
  const [failure, setFailure] = useState('');
  const [notice, setNotice] = useState('');
  const [confirm, setConfirm] = useState(false);
  const [done, setDone] = useState<Article>();
  const publishing = useRef(false);
  const conflictRef = useRef<HTMLDivElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const failureRef = useRef<HTMLParagraphElement>(null);
  // Both are at the end of the form, which on a phone can be far from what is on screen.
  useEffect(() => {
    if (notice) barRef.current?.scrollIntoView?.({ block: 'nearest' });
  }, [notice]);
  useEffect(() => {
    if (failure) failureRef.current?.scrollIntoView?.({ block: 'nearest' });
  }, [failure]);

  const text = useMemo(() => ({ title, body, cover }), [title, body, cover]);
  const untouched = !!base.text && sameText(text, base.text);

  const { sent, refresh } = useSentCall<SentArticle>(
    sentArticleKey(author, articleId),
    guest ? undefined : staticAeSdk?.api,
    (call, outcome) => {
      if (outcome.state !== 'confirmed') {
        setFailure(t(`articles.editor.publishError_${outcome.state === 'reverted' ? 'refused' : outcome.state}`));
        return;
      }
      try {
        const { article, postId } = publishedArticle(call, outcome.receipt);
        clearDraft(draftOwner, articleId, call.details);
        if (fromGuest) clearDraft(browserDraft, undefined, fromGuest);
        // Another tab can have sent it. This one's own text is not to be hidden then.
        if (untouched || sameText(text, call.details)) setDone(article);
        else setNotice(t('articles.editor.publishedOther', { title: article.title }));
        cachePublication(queryClient, article, call.details.document, postId, call.hash);
      } catch {
        setFailure(t('articles.editor.receiptError'));
      }
    },
  );
  const busy = !!step || !!sent;

  const newer = initial && isNewer(initial, base.version) && !busy && !done ? initial : undefined;
  const conflict = newer && !untouched && !sameText(text, textOf(newer)) ? newer : undefined;
  const startFrom = useCallback((version: Article) => {
    const next = textOf(version);
    setBase(baseOf(version));
    setTitle(next.title);
    setBody(next.body);
    setCover(next.cover);
  }, []);
  useEffect(() => {
    if (newer && !conflict) startFrom(newer);
  }, [conflict, newer, startFrom]);
  const resolveConflict = (choose: () => void) => {
    setConfirm(false);
    choose();
    titleRef.current?.focus();
  };

  const published = !!initial;
  const uploading = (coverBusy && !liveEditorOnly) || imageBusy;
  const minutes = readingMinutes(body);
  const words = body.trim() ? wordCount(body) : 0;

  const savePending = useRef<(() => void) | undefined>(undefined);
  useEffect(() => {
    const flush = () => savePending.current?.();
    window.addEventListener('pagehide', flush);
    return () => {
      window.removeEventListener('pagehide', flush);
      flush();
    };
  }, []);

  // The last draft this editor read or wrote: the only one it may remove.
  const ownDraft = useRef<DraftText | null>(draft);
  const save = useCallback(() => {
    writeDraft(draftOwner, articleId, { ...text, base: base.version });
    ownDraft.current = text;
    if (fromGuest) clearDraft(browserDraft, undefined, fromGuest);
  }, [articleId, draftOwner, base, text, fromGuest]);

  // Do not save an untouched article over a newer version. Flush typing on
  // navigation and before the wallet opens, even inside the debounce window.
  useEffect(() => {
    if (done) {
      savePending.current = undefined;
      return undefined;
    }
    // A wallet can connect from the global navigation before the autosave timer fires.
    if (!guest && guestBuffer) guestBuffer.current = undefined;
    if (guest && guestBuffer) {
      guestBuffer.current = text.title || text.body || text.cover ? { ...text, savedAt: '' } : null;
    }
    savePending.current = () => {
      savePending.current = undefined;
      try {
        if (!untouched && (text.title || text.body || text.cover)) save();
        else if (ownDraft.current) {
          clearDraft(draftOwner, articleId, ownDraft.current);
          if (fromGuest) clearDraft(browserDraft, undefined, fromGuest);
        }
        setStorageFailed(false);
      } catch {
        setStorageFailed(true);
        setNotice('');
      }
    };
    const timer = window.setTimeout(() => savePending.current?.(), 500);
    return () => window.clearTimeout(timer);
  }, [
    articleId, draftOwner, done, fromGuest, guest, guestBuffer, save, text, untouched,
  ]);

  const check = (intent: EditorIntent) => {
    const next = validateArticle({ title, body }, intent);
    setErrors(next);
    if (next.title) titleRef.current?.focus();
    else if (next.body) { setTab('write'); window.setTimeout(() => bodyRef.current?.focus(), 0); }
    return !next.title && !next.body;
  };

  const saveDraft = () => {
    setFailure(''); setNotice('');
    try {
      save();
      setStorageFailed(false);
      setNotice(t(guest || liveEditorOnly ? 'common:personal.saved' : 'articles.editor.draftSaved'));
    } catch {
      setStorageFailed(true);
    }
  };

  const insertImage = async (file?: File) => {
    if (guest || liveEditorOnly || !file || imageBusy) return;
    setFailure('');
    setImageBusy(true);
    try {
      const blob = await compressPostImage(file);
      const reference = await uploadArticleImage(blob, {
        authenticate,
        isCurrent: (address) => current.current === address,
        onProgress: () => {},
        signal: new AbortController().signal,
      });
      const textarea = bodyRef.current;
      const at = textarea ? textarea.selectionEnd : body.length;
      const alt = file.name.replace(/\.[^.]+$/, '').replace(/[[\]]/g, '');
      const snippet = `\n\n![${alt}](${reference})\n\n`;
      setBody((value) => `${value.slice(0, at)}${snippet}${value.slice(at)}`.replace(/^\n+/, ''));
    } catch (cause) {
      setFailure(t(editorFailure(cause, 'image', invalidate), { network: networkLabel }));
    } finally {
      setImageBusy(false);
    }
  };

  /**
   * Publish: the document (Markdown + images) is pinned on IPFS by the API, then the
   * writer's wallet signs one Tipping post that carries its reference. An edit is a
   * new version: the same steps with `supersedes` set to the article id.
   */
  const publish = async () => {
    if (guest || liveEditorOnly || publishing.current) return;
    publishing.current = true;
    savePending.current?.();
    setFailure(''); setNotice('');
    let stage: PublishStage | 'version' = 'checking';
    setStep(stage);
    try {
      const config = await fetchArticlesConfig();
      if (!config.enabled) throw new MediaAccessError('unavailable');
      if (config.network !== CONFIG.NETWORK) throw new MediaAccessError('serviceNetwork');
      stage = 'version';
      // What the page loaded can be minutes old. An article that the API has yet to index has no
      // newer version there, and pinning says so.
      const latest = articleId && await fetchArticleSummary(articleId).catch((cause) => {
        if (cause instanceof ArticleNotFoundError) return undefined;
        throw cause;
      });
      if (latest && isNewer(latest, base.version)) {
        const version = await fetchArticle(latest.id);
        queryClient.setQueriesData<Article>({ queryKey: ['article'] }, (cached) => (
          cached?.id === version.id ? version : cached
        ));
        return;
      }
      stage = 'verifying';
      setStep(stage);
      const session = await authenticate();
      if (session.address !== author) throw new AccountChangedError();
      // Before the document is pinned, which it should not be without the writer's wallet to sign
      // its post. The post is then signed by this account or not at all.
      const signer = pinSigner(sdk, author, isActiveAccount);
      const language = initial?.language || i18n.resolvedLanguage?.slice(0, 2) || null;
      stage = 'uploading';
      setStep(stage);
      const { reference, content, media } = await pinArticleDocument({
        title: title.trim(),
        body,
        cover,
        language,
        supersedes: articleId ?? null,
      }, session.token);
      stage = 'signing';
      setStep(stage);
      await sendArticle(signer, author, {
        ...text,
        document: { reference, content, media },
        language,
        edited: initial && {
          id: initial.id, authorName: initial.authorName, publishedAt: initial.publishedAt,
        },
        sentAt: new Date().toISOString(),
      });
    } catch (cause) {
      if (!(cause instanceof SendOnceError)) {
        setFailure(t(editorFailure(cause, stage, invalidate), { network: networkLabel }));
      } else if (cause.code !== 'alreadySent') {
        // Another tab's pending transaction is followed by useSentCall.
        setFailure(t(`articles.editor.publishError_${cause.code}`));
      }
    } finally {
      publishing.current = false;
      refresh();
      setStep(undefined);
      setConfirm(false);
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
  const liveEditor = liveEditorOnly && !busy && !uploading && !conflict;
  const flushDraft = () => savePending.current?.();
  const stepText = step ? t(`articles.editor.step_${step}`) : sent && t('articles.editor.step_confirming');

  return (
    <form
      className="article-editor__form"
      noValidate
      aria-busy={busy}
      onSubmit={(event) => {
        event.preventDefault();
        if (guest || liveEditorOnly || uploading || busy) return;
        if (conflict) conflictRef.current?.focus();
        else if (check('publish')) setConfirm(true);
      }}
    >
      {conflict && (
        <div ref={conflictRef} className="article-editor__conflict" role="alert" tabIndex={-1}>
          <p>{t('articles.editor.newerVersion')}</p>
          <div className="article-reader__actions">
            <button
              type="button"
              className="article-reader__button"
              onClick={() => resolveConflict(() => setBase(baseOf(conflict)))}
            >
              {t('articles.editor.keepDraft')}
            </button>
            {/* An image that is still uploading would land in the published text. */}
            <button
              type="button"
              className="article-reader__button"
              disabled={uploading}
              onClick={() => resolveConflict(() => startFrom(conflict))}
            >
              {t('articles.editor.discardDraft')}
            </button>
            <Link className="article-reader__button article-reader__button--ghost" to={articlePath(conflict.id)}>
              {t('articles.editor.viewArticle')}
            </Link>
          </div>
        </div>
      )}
      <div className="article-reader__sheet article-editor__sheet">
        {liveEditor && <LivePublisher text={text} articleId={articleId} flush={flushDraft} />}
        {!liveEditorOnly && (guest ? (
          <div className="article-editor__guest">
            <PenLine size={19} aria-hidden="true" />
            <span>{t('common:personal.articleHint')}</span>
          </div>
        ) : (
          <CoverField
            value={cover}
            onChange={setCover}
            session={imageSession}
            onBusyChange={setCoverBusy}
            disabled={busy}
          />
        ))}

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
            <p id={bodyHintId} className="article-editor__hint">
              {t(liveEditorOnly ? 'articles.editor.previewHint' : 'articles.editor.bodyHint')}
            </p>
            {!guest && !liveEditorOnly && (
              <>
                <button
                  type="button"
                  className="article-reader__button"
                  disabled={busy || imageBusy}
                  onClick={() => imageInput.current?.click()}
                >
                  {imageBusy ? <LoaderCircle className="article-editor__spin" aria-hidden /> : <ImagePlus aria-hidden="true" />}
                  {t('articles.editor.insertImage')}
                </button>
                <input
                  ref={imageInput}
                  type="file"
                  accept={POST_IMAGE_ACCEPT}
                  aria-label={t('articles.editor.insertImage')}
                  hidden
                  onChange={(event) => { const element = event.target; const file = element.files?.[0]; element.value = ''; insertImage(file); }}
                />
              </>
            )}
          </div>
          <div id={`${id}-panel-preview`} role="tabpanel" aria-labelledby={`${id}-tab-preview`} hidden={tab !== 'preview'} className="article-editor__preview">
            {/* Rendering a long article takes longer than the time between two keystrokes. */}
            {tab === 'preview' && (
              <>
                {cover && <CatalogImage className="article-reader__cover" src={imageUrl(cover, 'full') ?? ''} alt="" />}
                <div className="article-editor__preview-inner">
                  <h2 className="article-reader__title" dir="auto">{title.trim() || t('articles.editor.untitled')}</h2>
                  <div className="article-reader__body" dir="auto">
                    {body.trim()
                      ? <ArticleMarkdown>{body}</ArticleMarkdown>
                      : <p className="article-editor__hint">{t('articles.editor.previewEmpty')}</p>}
                  </div>
                </div>
              </>
            )}
          </div>
          {errors.body && (
            <p id={bodyErrorId} className="article-editor__error article-editor__error--block">
              <CircleAlert aria-hidden="true" />
              {t(errors.body)}
            </p>
          )}
        </div>
      </div>

      <div ref={barRef} className="article-editor__bar">
        <div className="article-editor__bar-status" role="status" aria-live="polite">
          {stepText && (
            <>
              <LoaderCircle className="article-editor__spin" aria-hidden />
              {stepText}
            </>
          )}
          {!stepText && uploading && t(coverBusy ? 'articles.editor.waitForCover' : 'articles.editor.imageUploading')}
          {!stepText && !uploading && notice && (
            <>
              <Check aria-hidden="true" />
              {notice}
            </>
          )}
        </div>
        <div className="article-editor__bar-actions">
          <button
            type="button"
            className="article-reader__button"
            disabled={busy}
            onClick={() => { if (check('draft')) saveDraft(); }}
          >
            {t('articles.editor.saveDraft')}
          </button>
          {liveEditor && <LiveEditorLink articleId={articleId} flush={flushDraft} />}
          {!liveEditorOnly && (guest ? (
            <ConnectWalletButton className="article-editor__connect" />
          ) : (
            <button type="submit" className="article-reader__button article-reader__button--primary" disabled={busy || uploading}>
              {published ? <Check aria-hidden="true" /> : <Send aria-hidden="true" />}
              {t(published ? 'articles.editor.saveChanges' : 'articles.editor.publish')}
            </button>
          ))}
        </div>
      </div>
      {storageFailed && (
        <div className="article-editor__failure" role="alert">
          <CircleAlert aria-hidden="true" />
          <span>{t('articles.editor.storageError')}</span>
          {!liveEditor && <DownloadDraft text={text} />}
        </div>
      )}
      {failure && (
        <p ref={failureRef} className="article-editor__failure" role="alert">
          <CircleAlert aria-hidden="true" />
          {failure}
        </p>
      )}

      {!guest && !liveEditorOnly && confirm && !conflict && (
        <ConfirmDialog
          title={t('articles.editor.publishConfirmTitle')}
          text={t('articles.editor.publishConfirmText')}
          confirm={step ? t(`articles.editor.step_${step}`) : t('articles.editor.publish')}
          busy={busy}
          onConfirm={() => publish()}
          onCancel={() => setConfirm(false)}
          onCloseAutoFocus={(event) => {
            if (!conflictRef.current) return;
            event.preventDefault();
            conflictRef.current.focus();
          }}
        />
      )}
    </form>
  );
};

/** Keep a guest draft separate from any existing writer draft. No automatic publishing. */
const NewArticle = ({ author, handoff }: Required<Pick<FormProps, 'author' | 'handoff'>>) => {
  const { t } = useTranslation('common', { keyPrefix: 'personal' });
  const [browser] = useState(() => (handoff.current === undefined
    ? readDraft(browserDraft) : handoff.current));
  const [writer] = useState(() => (author !== browserDraft ? readDraft(author) : null));
  const [owner, setOwner] = useState<string | undefined>(() => {
    if (author !== browserDraft && writer && browser) return undefined;
    return author;
  });

  // Two separate autosave slots mean choosing one never overwrites the other.
  if (!owner) {
    return (
      <div className="article-reader__sheet article-editor__sheet">
        <h2>{t('whichDraft')}</h2>
        <button type="button" className="article-reader__button" onClick={() => setOwner(browserDraft)}>
          {t('localDraft', { title: browser?.title || t('untitled') })}
        </button>
        <button type="button" className="article-reader__button" onClick={() => setOwner(author)}>
          {t('writerDraft', { title: writer?.title || t('untitled') })}
        </button>
      </div>
    );
  }
  const fromGuest = author !== browserDraft && !writer && browser ? browser : undefined;
  return (
    <ArticleEditorForm
      author={author}
      draftOwner={owner}
      handoff={handoff}
      fromGuest={fromGuest}
    />
  );
};

/** A new article can start locally. Edits still require the original writer's wallet. */
const ArticleEditor = () => {
  const { id } = useParams();
  const { t } = useTranslation(['social', 'common']);
  const { activeAccount } = useAeSdk();
  const editing = id !== undefined;
  const handoff = useRef<ArticleDraft | null | undefined>(undefined);
  const validId = !editing || ARTICLE_ID_PATTERN.test(id);
  const query = useArticle(editing && validId ? id : null);
  const heading = editing ? t('articles.editor.editTitle') : t('articles.editor.newTitle');
  useEffect(() => { window.scrollTo(0, 0); }, [id]);

  let content: ReactNode;
  if (!editing) {
    const author = activeAccount || browserDraft;
    content = <NewArticle key={author} author={author} handoff={handoff} />;
  } else if (!activeAccount) {
    content = (
      <EditorStatus icon={<PenLine className="article-editor__status-icon" aria-hidden="true" />} title={t('articles.editor.connectTitle')} text={t('articles.editor.connectText')}>
        <ConnectWalletButton className="article-editor__connect" />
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
    content = <ArticleEditorForm key={`${activeAccount}:${query.data?.id ?? 'new'}`} initial={query.data} author={activeAccount} />;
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
      <header className={editing ? 'article-editor__head' : 'article-editor__head is-new'}>
        <h1>{heading}</h1>
        {query.data && (
          <span className="article-editor__pill is-published">{t('articles.editor.status_published')}</span>
        )}
      </header>
      {content}
    </div>
  );
};

export default ArticleEditor;
