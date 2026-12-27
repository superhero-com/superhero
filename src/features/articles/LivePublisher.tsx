import { useEffect, useState } from 'react';
import {
  Check, Copy, Download, ExternalLink, PenLine,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { LIVE_PUBLISHER } from '@/features/profile-images/media-access';
import { copyToClipboard } from '@/utils/address';
import { articlePath } from './article-link';
import type { DraftText } from './drafts';

export const DownloadDraft = ({ text }: { text: DraftText }) => {
  const { t } = useTranslation('social');
  const download = () => {
    const cover = text.cover ? `![Cover](${text.cover})\n\n` : '';
    const file = new Blob([`# ${text.title}\n\n${cover}${text.body}`], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(file);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'superhero-article.md';
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  return (
    <button type="button" className="article-reader__button" onClick={download}>
      <Download aria-hidden="true" />
      {t('articles.editor.downloadDraft')}
    </button>
  );
};

// A preview cannot sign a challenge for another site. Keep the original
// editor open. No private draft text, media or credentials go in the link.
type EditorTarget = { articleId?: string; flush: () => void };

export const LiveEditorLink = ({
  articleId, flush, heading,
}: EditorTarget & { heading?: boolean }) => {
  const { t } = useTranslation('social');
  const path = articleId ? `${articlePath(articleId)}/edit` : '/articles/new';
  return (
    <a
      className={heading ? 'article-editor__site' : 'article-reader__button article-reader__button--primary'}
      href={`${LIVE_PUBLISHER}${path}`}
      target="_blank"
      rel="noopener noreferrer"
      onClick={flush}
    >
      {t(heading ? 'articles.editor.previewTitle' : 'articles.editor.openEditor')}
      <ExternalLink size={16} aria-hidden="true" />
    </a>
  );
};

export const LivePublisher = ({ text, ...target }: EditorTarget & { text: DraftText }) => {
  const { t } = useTranslation('social');
  const [copied, setCopied] = useState<'title' | 'body' | 'failed'>();
  useEffect(() => {
    if (!copied || copied === 'failed') return undefined;
    const timer = window.setTimeout(() => setCopied(undefined), 2000);
    return () => window.clearTimeout(timer);
  }, [copied]);
  const copy = async (field: 'title' | 'body') => {
    setCopied(await copyToClipboard(text[field]) ? field : 'failed');
  };
  return (
    <section className="article-editor__handoff" aria-label={t('articles.editor.previewTitle')}>
      <h2>
        <PenLine size={20} aria-hidden="true" />
        <LiveEditorLink {...target} heading />
      </h2>
      <p>{t('articles.editor.previewText')}</p>
      {(text.title || text.body || text.cover) && (
        <div className="article-editor__copy-actions">
          {(['title', 'body'] as const).map((field) => (
            <button
              type="button"
              className="article-reader__button"
              key={field}
              disabled={!text[field]}
              onClick={() => copy(field)}
              aria-live="polite"
            >
              {copied === field ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
              {copied === field ? t('articles.editor.copyDone')
                : t(field === 'title' ? 'articles.editor.copyTitle' : 'articles.editor.copyBody')}
            </button>
          ))}
          <DownloadDraft text={text} />
        </div>
      )}
      {copied === 'failed' && <p role="alert">{t('articles.editor.copyFailed')}</p>}
    </section>
  );
};
