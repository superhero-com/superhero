import {
  useCallback, useEffect, useMemo, useState, type ReactNode,
} from 'react';
import { useAeSdk } from '@/hooks/useAeSdk';
import { Viewer } from './useViewerAccess';
import { AccountSettingsDialog } from './AccountSettingsDialog';

function readPreference(key?: string) {
  try {
    return { key, enabled: !!key && localStorage.getItem(key) === 'true', error: false };
  } catch {
    return { key, enabled: false, error: true };
  }
}

export const ViewerAccessProvider = ({ children }: { children: ReactNode }) => {
  const { activeAccount } = useAeSdk();
  const key = activeAccount ? `superhero:show-nsfw:v1:${activeAccount}` : undefined;
  const [preference, setPreference] = useState(() => readPreference(key));
  const [open, setOpen] = useState(false);
  // Never apply the previous wallet's choice during an account change.
  const showNsfw = !!key && preference.key === key && preference.enabled;
  const error = preference.key === key && preference.error;

  useEffect(() => {
    setOpen(false);
    const refresh = () => setPreference(readPreference(key));
    const sync = (event: StorageEvent) => {
      if (event.key === key || event.key === null) refresh();
    };
    refresh();
    window.addEventListener('storage', sync);
    window.addEventListener('pageshow', refresh);
    return () => {
      window.removeEventListener('storage', sync);
      window.removeEventListener('pageshow', refresh);
    };
  }, [key]);

  const toggle = useCallback(() => {
    if (!key) return;
    try {
      if (showNsfw) localStorage.removeItem(key);
      else localStorage.setItem(key, 'true');
      setPreference({ key, enabled: !showNsfw, error: false });
    } catch {
      setPreference({ key, enabled: false, error: true });
    }
  }, [key, showNsfw]);

  const value = useMemo(() => ({
    showNsfw, error, toggle, openSettings: () => setOpen(true),
  }), [showNsfw, error, toggle]);

  return (
    <Viewer.Provider value={value}>
      {children}
      <AccountSettingsDialog open={open && !!key} onOpenChange={setOpen} />
    </Viewer.Provider>
  );
};
