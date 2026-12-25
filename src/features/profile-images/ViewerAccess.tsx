import {
  useCallback, useEffect, useMemo, useRef, useState, type ReactNode,
} from 'react';
import { useTranslation } from 'react-i18next';
import { imageRequest, type ImageSession } from './api';
import { Viewer, useViewerAccess } from './useViewerAccess';
import { useImageSession } from './useImageSession';

function revoke(session: ImageSession) {
  imageRequest('/auth/viewer/logout', {}, session.token).catch(() => {});
}

export const ViewerAccessProvider = ({ children }: { children: ReactNode }) => {
  const wallet = useImageSession('nsfw');
  const [consent, setConsent] = useState<ImageSession>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const generation = useRef(0);
  const session = consent && wallet.activeAccount === consent.address
    && consent.expiresAt > Date.now() ? consent : undefined;

  const clear = useCallback(() => {
    generation.current += 1;
    setConsent(undefined);
    setBusy(false);
    setError(false);
  }, []);
  useEffect(() => {
    clear();
    return () => { generation.current += 1; };
  }, [wallet.activeAccount, clear]);
  useEffect(() => {
    if (!consent) return undefined;
    const timer = setTimeout(clear, Math.max(0, consent.expiresAt - Date.now()));
    const leave = () => { clear(); revoke(consent); };
    window.addEventListener('pagehide', leave);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('pagehide', leave);
      revoke(consent);
    };
  }, [consent, clear]);

  const toggle = useCallback(async () => {
    if (busy || !wallet.activeAccount) return;
    if (session) { clear(); return; }
    setError(false);
    setBusy(true);
    generation.current += 1;
    const { current } = generation;
    try {
      const next = await wallet.authenticate();
      if (generation.current !== current) revoke(next);
      else setConsent(next);
    } catch {
      if (generation.current === current) setError(true);
    } finally {
      if (generation.current === current) setBusy(false);
    }
  }, [busy, wallet, session, clear]);
  const value = useMemo(() => ({
    session, busy, error, toggle,
  }), [session, busy, error, toggle]);
  return (
    <Viewer.Provider value={value}>
      {children}
    </Viewer.Provider>
  );
};

export const ViewerSetting = () => {
  const {
    session, busy, toggle, error,
  } = useViewerAccess();
  const { t } = useTranslation('common');
  const hint = busy ? 'viewer.confirm' : 'viewer.scope';
  return (
    <div className="px-2 py-2 max-w-64">
      <button
        type="button"
        role="switch"
        aria-checked={!!session}
        disabled={busy}
        className="flex min-h-11 w-full items-center justify-between gap-4 text-sm text-left"
        onClick={toggle}
      >
        {t('viewer.show')}
        <span className={`flex w-9 shrink-0 rounded-full p-1 ${session ? 'justify-end bg-blue-600' : 'bg-white/20'}`} aria-hidden="true">
          <span className="size-3.5 rounded-full bg-white" />
        </span>
      </button>
      <p className="text-xs text-muted-foreground" role="status">
        {t(error ? 'viewer.failed' : hint)}
      </p>
    </div>
  );
};
