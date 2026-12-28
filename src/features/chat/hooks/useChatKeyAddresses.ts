import { useEffect, useState } from 'react';
import { listChatKeys, subscribeChatKeys } from '../identity/chat-key-store';

/** The wallets that have a chat key saved in this browser. */
export function useChatKeyAddresses(): string[] {
  const [addresses, setAddresses] = useState<string[]>([]);
  useEffect(() => {
    let current = true;
    const read = () => listChatKeys().then(
      (keys) => { if (current) setAddresses(keys.map(({ address }) => address)); },
      () => {}, // Unreadable storage: those wallets are just not listed.
    );
    read();
    const unsubscribe = subscribeChatKeys(read);
    return () => { current = false; unsubscribe(); };
  }, []);
  return addresses;
}
