import { useEffect, useId, useState } from 'react';
import { MessageCircle } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { request, ShortsApiError } from './api';
import { formatCompact, formatNumber } from './shorts-format';

export const ShortsCommentButton = ({
  id, active, onClick,
}: { id: string; active: boolean; onClick: () => void }) => {
  const { t } = useTranslation('shorts');
  const descriptionId = useId();
  const [result, setResult] = useState<{ id: string; count: bigint }>();
  const count = result?.id === id ? result.count : undefined;
  useEffect(() => {
    if (!active) return undefined;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const read = async (retry = true) => {
      try {
        const stats = await request<{ comments: string }>(`/${encodeURIComponent(id)}/stats`, undefined, undefined, {
          signal: controller.signal, timeout: 20000,
        });
        if (!controller.signal.aborted && typeof stats.comments === 'string' && /^(0|[1-9]\d{0,77})$/.test(stats.comments)) {
          setResult({ id, count: BigInt(stats.comments) });
        }
      } catch (error) {
        // Keep the last count or dash. Retry a transient read once while still visible.
        if (!retry || controller.signal.aborted || !(error instanceof ShortsApiError)
          || ![500, 502, 503].includes(error.status)) return;
        const delay = Number(error.retryAfter || 1);
        if (Number.isFinite(delay) && delay <= 20) {
          timer = setTimeout(() => read(false), Math.max(1, delay) * 1000);
        }
      }
    };
    read();
    return () => { clearTimeout(timer); controller.abort(); };
  }, [id, active]);
  const description = count === undefined ? t('comments.countUnavailable')
    : t('comments.count', { count: Number(count), formatted: formatNumber(count) });
  return (
    <div className="sv-action">
      <button type="button" className="sv-action-button" aria-label={t('comments.label')} aria-describedby={descriptionId} title={t('comments.title')} onClick={onClick}>
        <MessageCircle size={23} aria-hidden="true" />
      </button>
      <strong id={descriptionId} className="sv-comment-count" aria-label={description} title={description}>
        {count === undefined ? '—' : formatCompact(count)}
      </strong>
    </div>
  );
};
