import {
  useCallback, useEffect, useRef, useState,
} from 'react';
import type { Node } from '@aeternity/aepp-sdk';
import {
  followSentCall, forgetSentCall, getSentCall, type SentCall, type SentCallOutcome,
} from '@/libs/sendOnce';

/**
 * The call saved under `key` by `sendCallOnce`, followed until the chain settles it, also after a
 * reload. While there is one, sending another could do the same thing twice. Call `refresh` after
 * sending.
 */
export function useSentCall<Details>(
  key: string,
  node: Node | undefined,
  onSettled: (sent: SentCall<Details>, outcome: SentCallOutcome) => void,
) {
  const [saved, setSaved] = useState(() => getSentCall<Details>(key));
  const onSettledRef = useRef(onSettled);
  onSettledRef.current = onSettled;
  const openKey = useRef<string | undefined>(undefined);
  // Follows the call itself, not in an effect: a wallet can sign after the page was left.
  const refresh = useCallback(() => {
    const latest = getSentCall<Details>(key);
    setSaved((current) => (latest?.hash === current?.hash ? current : latest));
    if (!latest || !node) return;
    followSentCall(latest, node).then((outcome) => {
      const isOpen = openKey.current === key;
      // Only its page can say that it failed, so it stays saved until that is open again. Success
      // is not held back: what `onSettled` tells the rest of the app is due now.
      if (outcome.state !== 'confirmed' && !isOpen) return;
      forgetSentCall(latest);
      if (isOpen) refresh();
      onSettledRef.current(latest, outcome);
    });
  }, [key, node]);
  useEffect(() => {
    openKey.current = key;
    refresh();
    return () => { openKey.current = undefined; };
  }, [key, refresh]);

  return { sent: saved?.key === key ? saved : undefined, refresh };
}
