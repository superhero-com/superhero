import { WalletButton } from '@/components/WalletButton';
import {
  useEffect, useMemo, useRef, useState, type CSSProperties,
} from 'react';
import {
  ChevronDown, ListFilter, LockKeyhole, MessageCircle, Send, X,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { request, ShortsApiError } from './api';
import { ShortsDialog } from './shorts-dialog';
import { ShortsCreator } from './shorts-creator';
import { ShortsCommentTime } from './shorts-comment-time';
import { formatNumber } from './shorts-format';
import { errorText, showText, type ShortsText } from './shorts-text';
import {
  loadCommentPage, matchesPublishedComment, mergeComments, type CommentPage, type PublishedComment,
} from './shorts-comment-page';
import type { ShortsContractPolicy } from './shorts-contract-policy';
import './shorts-comments.css';

const CommentBody = ({ text }: { text: string }) => {
  const { t } = useTranslation('shorts');
  const [expanded, setExpanded] = useState(false);
  const [overflows, setOverflows] = useState(false);
  const ref = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    const element = ref.current;
    if (!element || expanded) return undefined;
    const measure = () => setOverflows(element.scrollHeight > element.clientHeight + 1);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [text, expanded]);
  return (
    <>
      <p ref={ref} dir="auto" className={`sh-comment-text${expanded ? '' : ' is-collapsed'}`}>{text}</p>
      {(overflows || expanded) && (
        <button type="button" className="sh-comment-expand" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          {t(expanded ? 'comments.showLess' : 'comments.readMore')}
        </button>
      )}
    </>
  );
};

export const ShortsComments = ({
  id, creator, actor, policy, busy, walletPending,
  revision, publishedComment, onClose, onConnect, onAdd,
}: {
  id: string; creator?: string; actor: string; policy: ShortsContractPolicy;
  busy: boolean; walletPending: boolean; revision: number;
  publishedComment?: PublishedComment;
  onClose: () => void; onConnect: () => unknown;
  onAdd: (text: string) => Promise<boolean>;
}) => {
  const { t } = useTranslation('shorts');
  const [page, setPage] = useState<CommentPage>();
  const [text, setText] = useState('');
  const [expanded, setExpanded] = useState(false);
  const [sort, setSort] = useState('newest');
  const [error, setError] = useState<ShortsText>('');
  const [submitFailed, setSubmitFailed] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [loading, setLoading] = useState(false);
  const [reload, setReload] = useState(0);
  const [viewport, setViewport] = useState<{ height: number; top: number }>();
  const pending = useRef<AbortController | undefined>(undefined);
  const generation = useRef(0);
  const submission = useRef(false);
  const draftScope = useRef('');
  draftScope.current = `${id}:${actor}`;
  const list = useRef<HTMLDivElement>(null);
  const posted = useRef<HTMLLIElement>(null);
  const [highlighted, setHighlighted] = useState<string>();
  const target = useRef<PublishedComment | undefined>(undefined);
  const lastPublished = useRef(publishedComment);
  const lookupAttempts = useRef(0);
  const input = useRef<HTMLTextAreaElement>(null);
  const working = busy || submitting;
  useEffect(() => {
    const visible = window.visualViewport;
    if (!visible) return undefined;
    const update = () => setViewport({ height: visible.height, top: visible.offsetTop });
    update();
    visible.addEventListener('resize', update);
    visible.addEventListener('scroll', update);
    return () => {
      visible.removeEventListener('resize', update);
      visible.removeEventListener('scroll', update);
    };
  }, []);
  useEffect(() => {
    setText(''); setExpanded(false); setSubmitFailed(false);
    target.current = undefined; setHighlighted(undefined);
  }, [id, actor]);
  useEffect(() => {
    if (publishedComment === lastPublished.current) return;
    lastPublished.current = publishedComment;
    if (!publishedComment || publishedComment.videoId !== id
      || publishedComment.author !== actor) return;
    target.current = publishedComment; lookupAttempts.current = 0;
    setText(''); setExpanded(false); setSubmitFailed(false);
    setReload((value) => value + 1);
  }, [publishedComment, id, actor]);
  useEffect(() => {
    const controller = new AbortController();
    let retry: ReturnType<typeof setTimeout>;
    generation.current += 1;
    const { current } = generation;
    pending.current?.abort(); pending.current = controller;
    setLoading(true); setError(''); setPage(undefined);
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(20000)]);
    loadCommentPage(id, signal, target.current)
      .then((result) => {
        if (generation.current !== current || controller.signal.aborted) return;
        setPage(result);
        if (!target.current) return;
        const match = result.items.find((item) => matchesPublishedComment(item, target.current!));
        if (match) {
          setHighlighted(match.id); target.current = undefined;
        } else if (lookupAttempts.current < 5) {
          lookupAttempts.current += 1;
          retry = setTimeout(() => setReload((value) => value + 1), 2000);
        } else setError({ key: 'comments.publishedReload' });
      })
      .catch((reason) => {
        if (controller.signal.aborted) return;
        if (reason instanceof ShortsApiError && reason.status === 409
          && lookupAttempts.current < 5) {
          lookupAttempts.current += 1;
          retry = setTimeout(() => setReload((value) => value + 1), 1000);
        } else setError(errorText(reason, 'comments.unavailable'));
      })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => { clearTimeout(retry); controller.abort(); pending.current?.abort(); };
  }, [id, actor, revision, reload]);
  useEffect(() => { if (list.current) list.current.scrollTop = 0; }, [id, sort, revision, reload]);
  useEffect(() => {
    if (!highlighted || !posted.current || !list.current) return;
    const container = list.current;
    container.scrollTo({
      top: container.scrollTop + posted.current.getBoundingClientRect().top
        - container.getBoundingClientRect().top - 12,
      behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
    });
    posted.current.focus({ preventScroll: true });
  }, [highlighted]);
  useEffect(() => {
    if (!input.current) return;
    input.current.style.height = 'auto';
    input.current.style.height = `${Math.min(input.current.scrollHeight + 2, 144)}px`;
    input.current.style.overflowY = input.current.scrollHeight > 142 ? 'auto' : 'hidden';
  }, [text, expanded, actor]);
  const more = async () => {
    if (!page?.next || loading) return;
    const controller = new AbortController();
    pending.current?.abort(); pending.current = controller;
    const { current } = generation;
    setLoading(true); setError('');
    try {
      const next = await request<CommentPage>(`/${encodeURIComponent(id)}/comments?cursor=${encodeURIComponent(page.next)}&version=${encodeURIComponent(page.version)}`, undefined, undefined, { signal: controller.signal, timeout: 20000 });
      if (generation.current === current && !controller.signal.aborted) {
        setPage({ ...next, items: mergeComments(page.items, next.items) });
      }
    } catch (reason) {
      if (controller.signal.aborted) return;
      if (reason instanceof ShortsApiError && reason.status === 409) {
        setReload((value) => value + 1);
      } else setError(errorText(reason, 'comments.unavailable'));
    } finally { if (!controller.signal.aborted) setLoading(false); }
  };
  const comments = useMemo(() => [...(page?.items || [])].sort((a, b) => {
    const delta = BigInt(a.height) - BigInt(b.height) || BigInt(a.id) - BigInt(b.id);
    const order = delta < 0n ? -1 : Number(delta > 0n);
    return sort === 'newest' ? -order : order;
  }), [page, sort]);
  const chars = [...text].length;
  const bytes = new TextEncoder().encode(text).length;
  const tooLong = chars > policy.maxCommentChars || bytes > policy.maxCommentBytes;
  const valid = text.trim().length > 0 && !tooLong;
  const composing = expanded || !!text || working;
  const submit = async () => {
    if (!valid || working || submission.current || !policy.commentsEnabled) return;
    const scope = draftScope.current;
    submission.current = true; setSubmitting(true); setSubmitFailed(false);
    try {
      if (await onAdd(text) && scope === draftScope.current) { setText(''); setExpanded(false); }
    } catch {
      if (scope === draftScope.current) setSubmitFailed(true);
    } finally { submission.current = false; setSubmitting(false); }
  };
  return (
    <ShortsDialog
      label={t('comments.label')}
      className="sh-comments-dialog"
      busy={working}
      suspended={walletPending}
      keepVisibleWhenSuspended
      onClose={onClose}
      style={viewport ? {
        '--sh-comments-viewport-height': `${viewport.height}px`,
        '--sh-comments-viewport-top': `${viewport.top}px`,
      } as CSSProperties : undefined}
    >
      <section className="sh-comments">
        <header className="sh-comments-header">
          <div className="sh-comments-heading">
            <h2>
              {t('comments.title')}
              {' '}
              {page && <span className="sh-comments-count">{formatNumber(BigInt(page.total))}</span>}
            </h2>
            <div className="sh-comments-controls">
              <label className="sh-comments-sort" htmlFor="short-comment-sort" title={t('comments.sortTitle', { order: t(`comments.${sort}`) })}>
                <ListFilter size={20} aria-hidden="true" />
                <select id="short-comment-sort" aria-label={t(page?.next ? 'comments.sortLoaded' : 'comments.sort')} value={sort} onChange={(event) => setSort(event.target.value)}>
                  <option value="newest">{t(page?.next ? 'comments.newestLoaded' : 'comments.newest')}</option>
                  <option value="oldest">{t(page?.next ? 'comments.oldestLoaded' : 'comments.oldest')}</option>
                </select>
              </label>
              <button type="button" className="sh-comments-close" aria-label={t('comments.close')} disabled={working} onClick={onClose}><X size={20} aria-hidden="true" /></button>
            </div>
          </div>
          {page?.next && <p className="sh-comments-loaded">{t('comments.loadedCount', { loaded: formatNumber(page.items.length), total: formatNumber(BigInt(page.total)) })}</p>}
        </header>
        {/* The named region lets keyboard users scroll without tabbing through every author. */}
        {/* eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex */}
        <div ref={list} className="sh-comments-list" role="region" aria-label={t('comments.title')} aria-busy={loading} tabIndex={0}>
          {comments.length > 0 && (
            <ol className="sh-comment-items">
              {comments.map((comment) => (
                <li key={comment.id} ref={comment.id === highlighted ? posted : undefined} tabIndex={-1} className={comment.id === highlighted ? 'is-new-comment' : undefined}>
                  <article className="sh-comment">
                    <ShortsCreator address={comment.author} compact>
                      <ShortsCommentTime height={comment.height} />
                    </ShortsCreator>
                    {(comment.author === creator || comment.author === actor) && (
                      <div className="sh-comment-badges">
                        {comment.author === creator && <span>{t('comments.creator')}</span>}
                        {comment.author === actor && <span>{t('comments.you')}</span>}
                      </div>
                    )}
                    <div className="sh-comment-body"><CommentBody text={comment.text} /></div>
                  </article>
                </li>
              ))}
            </ol>
          )}
          {page && !page.items.length && !loading && (
            <div className="sh-comments-empty">
              <span className="sh-comments-empty-icon"><MessageCircle size={28} aria-hidden="true" /></span>
              <h3>{t('comments.emptyTitle')}</h3>
              <p>{t('comments.emptyText')}</p>
            </div>
          )}
          {loading && !page && (
          <div className="sh-comments-skeleton" aria-hidden="true">
            {[0, 1, 2].map((key) => (
              <div key={key}>
                <i />
                <span />
                <span />
              </div>
            ))}
          </div>
          )}
          {loading && <p className="sh-comments-loading" role="status">{t('comments.loading')}</p>}
          {error && (
            <div className="sh-comments-error" role="alert">
              <strong>{t(page ? 'comments.loadMoreFailed' : 'comments.loadFailed')}</strong>
              <p>{showText(error)}</p>
              <button type="button" disabled={loading} onClick={() => (page?.next && !target.current ? more() : setReload((value) => value + 1))}>{t('common.retry')}</button>
            </div>
          )}
          {page?.next && !error && (
          <button type="button" className="sh-comments-more" disabled={loading} onClick={more}>
            {t(loading ? 'comments.loadingMore' : 'comments.more')}
            <ChevronDown size={16} aria-hidden="true" />
          </button>
          )}
        </div>
        <footer className="sh-comments-footer">
          {actor ? (
            <form className={`sh-comment-form${composing ? ' is-expanded' : ''}`} onSubmit={(event) => { event.preventDefault(); submit(); }}>
              <label htmlFor="short-comment-text">
                <span className="sh-comment-label">{t('comments.add')}</span>
                <textarea
                  ref={input}
                  id="short-comment-text"
                  placeholder={t('comments.placeholder')}
                  value={text}
                  dir={text ? 'auto' : undefined}
                  onFocus={() => setExpanded(true)}
                  onChange={(event) => { setText(event.target.value); setSubmitFailed(false); }}
                  disabled={working || !policy.commentsEnabled}
                  aria-invalid={tooLong || undefined}
                  aria-describedby={`short-comment-notice${composing ? ' short-comment-limit' : ''}`}
                  rows={1}
                />
              </label>
              {composing && (
                <div className="sh-comment-composer-details">
                  <div id="short-comment-limit" className={`sh-comment-limit${tooLong ? ' is-invalid' : ''}`} aria-live="polite">
                    <span>{t('comments.characters', { used: chars, max: policy.maxCommentChars })}</span>
                    {tooLong && <span>{t(chars > policy.maxCommentChars ? 'comments.tooLong' : 'comments.tooManyBytes')}</span>}
                  </div>
                  <div className="sh-comment-form-actions">
                    <button type="button" className="sh-comment-cancel" disabled={working} onClick={() => { setText(''); setExpanded(false); setSubmitFailed(false); }}>{t('common.cancel')}</button>
                    <button type="submit" className="primary sh-comment-submit" disabled={working || !valid || !policy.commentsEnabled}>
                      <Send size={15} aria-hidden="true" />
                      {t(working ? 'comments.submitting' : 'comments.submit')}
                    </button>
                  </div>
                </div>
              )}
              <p id="short-comment-notice" className="sh-comment-notice">
                <LockKeyhole size={13} aria-hidden="true" />
                <span>{t('comments.publicNotice')}</span>
              </p>
              {!policy.commentsEnabled && <p className="sh-comment-paused" role="status">{t('comments.paused')}</p>}
            </form>
          ) : (
            <div className="sh-comments-connect">
              <div>
                <MessageCircle size={20} aria-hidden="true" />
                <span>
                  <strong>{t('comments.connectTitle')}</strong>
                  <small>{t('comments.connectText')}</small>
                </span>
              </div>
              <WalletButton disabled={busy} onClick={onConnect}>{t('comments.connect')}</WalletButton>
            </div>
          )}
          {submitFailed && <p className="sh-comment-submit-error" role="alert">{t('comments.notPublished')}</p>}
        </footer>
      </section>
    </ShortsDialog>
  );
};
