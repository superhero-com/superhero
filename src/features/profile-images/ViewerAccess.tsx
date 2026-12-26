import {
  useCallback, useEffect, useMemo, useRef, useState, type ReactNode,
} from 'react';
import { imageRequest, ImageRequestError, type ImageSession } from './api';
import { Viewer } from './useViewerAccess';
import { useImageSession } from './useImageSession';
import { AccountSettingsDialog } from './AccountSettingsDialog';

function revoke(session: ImageSession) {
  imageRequest('/auth/viewer/logout', {}, session.token).catch(() => {});
}

async function settings(address: string, showNsfw?: boolean) {
  type Response = ImageSession & { signedIn?: boolean };
  const result = await imageRequest<Response>('/auth/viewer/settings', { address, showNsfw });
  if (result.signedIn === false && showNsfw === undefined) return undefined;
  if (result.address !== address || !/^[a-f0-9]{64}$/.test(result.token)
    || !Number.isSafeInteger(result.expiresAt) || result.expiresAt <= Date.now()
    || typeof result.showNsfw !== 'boolean'
    || (showNsfw !== undefined && result.showNsfw !== showNsfw)) {
    throw new Error('Invalid account settings response');
  }
  return result;
}

export const ViewerAccessProvider = ({ children }: { children: ReactNode }) => {
  const { activeAccount: address, authenticate } = useImageSession('nsfw');
  const [login, setLogin] = useState<ImageSession>();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const generation = useRef(0);
  const pending = useRef(false);
  const previous = useRef<ImageSession | undefined>(undefined);
  const verified = login && login.address === address && login.expiresAt > Date.now()
    ? login : undefined;
  const session = verified?.showNsfw ? verified : undefined;

  const apply = useCallback((next?: ImageSession) => {
    previous.current = next;
    setLogin((current) => (current?.token === next?.token && current?.showNsfw === next?.showNsfw
      && current?.expiresAt === next?.expiresAt ? current : next));
  }, []);
  const signOut = useCallback(() => {
    generation.current += 1;
    pending.current = false;
    if (previous.current) revoke(previous.current);
    apply();
    setOpen(false);
    setBusy(false);
    setError(false);
  }, [apply]);

  // A reload can resume the same signed session. Never prompt the wallet in
  // the background or send a viewer token to a different account.
  const refresh = useCallback(async () => {
    if (!address || pending.current) return;
    generation.current += 1;
    const { current } = generation;
    try {
      const next = await settings(address);
      if (generation.current !== current) return;
      apply(next);
      setError(false);
    } catch (reason) {
      if (generation.current !== current) return;
      const expired = reason instanceof ImageRequestError && reason.status === 401;
      // Hide media immediately on a network error, but keep the last login
      // available for a disconnect or a retry when connectivity returns.
      if (expired) apply();
      else setLogin(undefined);
      setError(!expired);
    }
  }, [address, apply]);

  useEffect(() => {
    if (previous.current && previous.current.address !== address) revoke(previous.current);
    generation.current += 1;
    pending.current = false;
    apply();
    setError(false);
    setOpen(false);
    setBusy(false);
    if (!address) return undefined;
    refresh();
    const check = () => { if (!document.hidden) refresh(); };
    window.addEventListener('focus', check);
    window.addEventListener('pageshow', check);
    const timer = window.setInterval(() => { if (previous.current) check(); }, 60000);
    return () => {
      generation.current += 1;
      clearInterval(timer);
      window.removeEventListener('focus', check);
      window.removeEventListener('pageshow', check);
    };
  }, [address, apply, refresh]);

  useEffect(() => {
    if (!login) return undefined;
    const timer = setTimeout(() => apply(), Math.max(0, login.expiresAt - Date.now()));
    return () => clearTimeout(timer);
  }, [login, apply]);

  const toggle = useCallback(async () => {
    if (pending.current || !address) return;
    pending.current = true;
    setError(false);
    setBusy(true);
    generation.current += 1;
    const { current } = generation;
    try {
      const next = verified ? await settings(address, !verified.showNsfw) : await authenticate();
      if (generation.current === current) apply(next);
      else if (next && !verified) revoke(next);
    } catch {
      if (generation.current === current) {
        setLogin(undefined);
        setError(true);
      }
    } finally {
      if (generation.current === current) {
        pending.current = false;
        setBusy(false);
      }
    }
  }, [address, authenticate, apply, verified]);

  const openSettings = useCallback(() => { setOpen(true); refresh(); }, [refresh]);
  const value = useMemo(() => ({
    session, busy, error, toggle, openSettings, signOut,
  }), [session, busy, error, toggle, openSettings, signOut]);

  return (
    <Viewer.Provider value={value}>
      {children}
      <AccountSettingsDialog
        open={open && !!address}
        onOpenChange={setOpen}
        verified={!!verified}
      />
    </Viewer.Provider>
  );
};
