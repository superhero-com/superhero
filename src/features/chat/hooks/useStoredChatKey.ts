import { useCallback, useEffect, useState } from 'react';
import { loadChatKey, subscribeChatKeys, type StoredChatKey } from '../identity/chat-key-store';

export interface StoredChatKeyState {
  /** Undefined until it has been read. */
  key: StoredChatKey | null | undefined;
  failed: boolean;
  reload: () => void;
}

/** The encrypted chat key saved here for this wallet. */
export function useStoredChatKey(address: string | undefined): StoredChatKeyState {
  const [result, setResult] = useState<{
    address: string; key?: StoredChatKey | null; failed: boolean;
  }>();
  const [attempt, setAttempt] = useState(0);
  const reload = useCallback(() => setAttempt((value) => value + 1), []);

  useEffect(() => subscribeChatKeys(reload), [reload]);
  useEffect(() => {
    if (!address) return undefined;
    let current = true;
    loadChatKey(address).then(
      (key) => { if (current) setResult({ address, key, failed: false }); },
      () => { if (current) setResult({ address, failed: true }); },
    );
    return () => { current = false; };
  }, [address, attempt]);

  const known = result?.address === address ? result : undefined;
  return { key: known?.key, failed: !!known?.failed, reload };
}
