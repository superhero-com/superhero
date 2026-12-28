import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { XLinkChangePending } from '@/components/XLinkChangePending';
import { canLinkX, useLinkX } from '@/hooks/useLinkX';
import type { useXAccount } from './useXAccount';

/** The X account of this wallet, or the way to link one. */
export const XAccountBar = ({ address, x }: {
  address: string; x: ReturnType<typeof useXAccount>;
}) => {
  const { t } = useTranslation('calendar');
  const { connectingX, linkX } = useLinkX();
  const [failed, setFailed] = useState(false);
  if (x.state === 'pending') return <XLinkChangePending change={x.change} className="cal-x-pending" />;
  return (
    <div className="cal-x">
      <strong>X</strong>
      {x.state === 'linked' && <bdi>{`@${x.username}`}</bdi>}
      {x.state === 'loading' && <span>{t('xLoading')}</span>}
      {x.state === 'error' && (
        <>
          <span role="alert">{t('xError')}</span>
          <button type="button" className="cal-button cal-button--small" onClick={x.retry}>{t('retry')}</button>
        </>
      )}
      {x.state === 'none' && (canLinkX() ? (
        <button
          type="button"
          className="cal-button cal-button--small"
          disabled={connectingX}
          onClick={() => {
            setFailed(false);
            linkX(address, '/calendar').catch(() => setFailed(true));
          }}
        >
          {t('linkX')}
        </button>
      ) : <span>{t('xUnavailable')}</span>)}
      {failed && <span className="cal-error" role="alert">{t('xLinkFailed')}</span>}
    </div>
  );
};
