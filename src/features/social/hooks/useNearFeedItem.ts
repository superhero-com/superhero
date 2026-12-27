import { type RefObject, useEffect, useState } from 'react';

type Listener = (near: boolean) => void;
const listeners = new Map<Element, Listener>();
let observer: IntersectionObserver | undefined;

// One observer for the whole feed, including pages appended by infinite scroll.
export function useNearFeedItem(ref: RefObject<HTMLElement | null>, watch: boolean) {
  const enabled = watch && typeof IntersectionObserver === 'function';
  const [near, setNear] = useState(false);

  useEffect(() => {
    const node = ref.current;
    if (!enabled || !node) return undefined;
    observer ??= new IntersectionObserver((entries) => {
      entries.forEach((entry) => listeners.get(entry.target)?.(entry.isIntersecting));
    }, { rootMargin: '400px 0px' });
    listeners.set(node, setNear);
    observer.observe(node);
    return () => {
      observer?.unobserve(node);
      listeners.delete(node);
      if (!listeners.size) {
        observer?.disconnect();
        observer = undefined;
      }
    };
  }, [ref, enabled]);

  return !enabled || near;
}
