import { useEffect, useState } from 'react';

// Load a panel on first use, then preserve local state (drafts, pending saves)
// if it's hidden and reopened during the same visit.
export function useOnceRequested(requested: boolean) {
  const [started, setStarted] = useState(requested);
  useEffect(() => {
    if (requested) setStarted(true);
  }, [requested]);
  return started || requested;
}
