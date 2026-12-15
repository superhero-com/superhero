import type { JourneyEvent } from './events';

/**
 * What a visitor did on a page before leaving it, so an exit can be told apart from a bounce.
 *
 * - `page_engaged`, at most once per page view: after 10 s with the tab visible, a scroll past
 *   half the page, or a tap on a control (link, button, tab, field).
 * - `outbound_click`: a link to another site (explorer, X, a wallet app, a link preview).
 * - `new_tab_open`: a link to this app opened in a new tab (ctrl/cmd/shift or middle click,
 *   or `target="_blank"`). The new tab starts its own anonymous id, so without this the page
 *   it came from would only show as an exit.
 *
 * Only the event name is recorded. Never the link, the text or anything about the element.
 */

export const ENGAGED_AFTER_MS = 10_000;
export const ENGAGED_SCROLL_RATIO = 0.5;
/** Scrolls this soon after a page view are the app restoring a position, not the visitor. */
export const SCROLL_GRACE_MS = 1_000;

const CONTROL_SELECTOR = [
  'a[href]',
  'button',
  'input',
  'select',
  'textarea',
  'summary',
  'label',
  '[role="button"]',
  '[role="tab"]',
  '[role="link"]',
  '[role="menuitem"]',
  '[role="option"]',
].join(',');

type Track = (name: JourneyEvent) => void;

type WinLike = Pick<Window, 'addEventListener' | 'removeEventListener' | 'setTimeout' | 'clearTimeout'> & {
  location: { href: string; origin: string };
  document: Pick<Document, 'addEventListener' | 'removeEventListener' | 'visibilityState'> & {
    documentElement?: { scrollHeight: number } | null;
  };
  scrollY?: number;
  innerHeight?: number;
};

export type PageEngagement = {
  /** A new page view started: forget what happened on the last one. */
  pageView: () => void;
  stop: () => void;
};

/**
 * Where a link leads, seen from this page: `external` (another site or app), `internal`, or
 * `ignore` (no real target, such as `#` or `javascript:`).
 */
export function classifyLink(href: string | null | undefined, base: { href: string; origin: string }): 'external' | 'internal' | 'ignore' {
  if (!href) return 'ignore';
  const trimmed = href.trim();
  if (!trimmed || trimmed.startsWith('#')) return 'ignore';
  let url: URL;
  try {
    url = new URL(trimmed, base.href);
  } catch {
    return 'ignore';
  }
  // Script and in-page URLs lead nowhere.
  if (/^(javascript|data|blob|about):$/i.test(url.protocol)) return 'ignore';
  return url.origin === base.origin ? 'internal' : 'external';
}

/**
 * The event for opening `href` from code (`window.open`, a share button), or null when it
 * stays in this tab on this app. Same rules as a link click.
 */
export function linkOpenEvent(
  href: string | null | undefined,
  newTab: boolean,
  base: { href: string; origin: string },
): JourneyEvent | null {
  const kind = classifyLink(href, base);
  if (kind === 'external') return 'outbound_click';
  if (kind === 'internal' && newTab) return 'new_tab_open';
  return null;
}

function closest(target: EventTarget | null, selector: string): Element | null {
  const el = target as Element | null;
  if (!el || typeof el.closest !== 'function') return null;
  try {
    return el.closest(selector);
  } catch {
    return null;
  }
}

export function createPageEngagement(
  win: WinLike,
  track: Track,
  now: () => number = () => Date.now(),
): PageEngagement {
  let engaged = false;
  let visibleMs = 0;
  let visibleSince: number | null = null;
  let timer: ReturnType<typeof setTimeout> | number | null = null;
  let pageViewAt = now();

  const hidden = () => win.document.visibilityState === 'hidden';

  const clearTimer = () => {
    if (timer === null) return;
    try { win.clearTimeout(timer as number); } catch { /* ignore */ }
    timer = null;
  };

  const fire = () => {
    if (engaged) return;
    engaged = true;
    clearTimer();
    visibleSince = null;
    track('page_engaged');
  };

  const arm = () => {
    clearTimer();
    if (engaged || hidden()) return;
    visibleSince = now();
    try {
      timer = win.setTimeout(() => {
        timer = null;
        fire();
      }, Math.max(0, ENGAGED_AFTER_MS - visibleMs));
    } catch {
      timer = null;
    }
  };

  const pause = () => {
    if (visibleSince !== null) visibleMs += Math.max(0, now() - visibleSince);
    visibleSince = null;
    clearTimer();
  };

  const onVisibility = () => {
    if (engaged) return;
    if (hidden()) pause();
    else arm();
  };

  const onScroll = () => {
    if (engaged || now() - pageViewAt < SCROLL_GRACE_MS) return;
    try {
      const scrolled = win.scrollY ?? 0;
      const total = win.document.documentElement?.scrollHeight ?? 0;
      if (scrolled <= 0 || total <= 0) return;
      if ((scrolled + (win.innerHeight ?? 0)) / total >= ENGAGED_SCROLL_RATIO) fire();
    } catch {
      // ignore
    }
  };

  const onLink = (event: MouseEvent, newTabClick: boolean) => {
    const link = closest(event.target, 'a[href]') as HTMLAnchorElement | null;
    if (!link) return;
    const newTab = newTabClick || link.getAttribute('target') === '_blank';
    const name = linkOpenEvent(link.getAttribute('href'), newTab, win.location);
    if (name) track(name);
  };

  const onClick = (event: MouseEvent) => {
    try {
      onLink(event, event.ctrlKey || event.metaKey || event.shiftKey);
      if (closest(event.target, CONTROL_SELECTOR)) fire();
    } catch {
      // never break a click
    }
  };

  const onAuxClick = (event: MouseEvent) => {
    try {
      if (event.button !== 1) return;
      onLink(event, true);
      if (closest(event.target, CONTROL_SELECTOR)) fire();
    } catch {
      // ignore
    }
  };

  const opts = { capture: true, passive: true } as AddEventListenerOptions;
  win.document.addEventListener('click', onClick as EventListener, opts);
  win.document.addEventListener('auxclick', onAuxClick as EventListener, opts);
  win.document.addEventListener('visibilitychange', onVisibility, opts);
  win.addEventListener('scroll', onScroll, opts);

  return {
    pageView: () => {
      engaged = false;
      pageViewAt = now();
      visibleMs = 0;
      visibleSince = null;
      arm();
    },
    stop: () => {
      clearTimer();
      win.document.removeEventListener('click', onClick as EventListener, opts);
      win.document.removeEventListener('auxclick', onAuxClick as EventListener, opts);
      win.document.removeEventListener('visibilitychange', onVisibility, opts);
      win.removeEventListener('scroll', onScroll, opts);
    },
  };
}
