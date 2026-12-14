import {
  afterEach, beforeEach, describe, expect, it, vi,
} from 'vitest';
import {
  classifyLink,
  createPageEngagement,
  ENGAGED_AFTER_MS,
  linkOpenEvent,
  SCROLL_GRACE_MS,
} from '../engagement';
import { JOURNEY_EVENTS } from '../events';

const BASE = { href: 'https://superhero.com/trends/tokens/WORD', origin: 'https://superhero.com' };

function makeWin() {
  let clock = 1_700_000_000_000;
  const doc = {
    visibilityState: 'visible' as DocumentVisibilityState,
    documentElement: { scrollHeight: 4000 },
    addEventListener: document.addEventListener.bind(document),
    removeEventListener: document.removeEventListener.bind(document),
  };
  const win = {
    location: BASE,
    document: doc,
    scrollY: 0,
    innerHeight: 800,
    addEventListener: window.addEventListener.bind(window),
    removeEventListener: window.removeEventListener.bind(window),
    setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms),
    clearTimeout: (t: number) => clearTimeout(t),
    tick: (ms: number) => { clock += ms; vi.advanceTimersByTime(ms); },
    now: () => clock,
  };
  return win;
}

function setup() {
  const win = makeWin();
  const track = vi.fn();
  const engagement = createPageEngagement(win as any, track, win.now);
  engagement.pageView();
  const names = () => track.mock.calls.map(([n]) => n);
  return {
    win, track, engagement, names,
  };
}

function clickOn(html: string, selector: string, init: MouseEventInit = {}) {
  document.body.innerHTML = html;
  const el = document.querySelector(selector) as HTMLElement;
  el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, ...init }));
}

describe('page engagement', () => {
  let current: ReturnType<typeof setup> | null = null;
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => {
    current?.engagement.stop();
    current = null;
    document.body.innerHTML = '';
    vi.useRealTimers();
  });
  const start = () => { current = setup(); return current; };

  it('every event it sends is on the closed list', () => {
    ['page_engaged', 'outbound_click', 'new_tab_open'].forEach((name) => {
      expect(JOURNEY_EVENTS).toContain(name);
    });
  });

  it('a visitor who leaves within 10 s without touching anything sends nothing (a bounce)', () => {
    const { win, names } = start();
    win.tick(ENGAGED_AFTER_MS - 1);
    expect(names()).toEqual([]);
  });

  it('marks the page engaged after 10 s visible, once', () => {
    const { win, names } = start();
    win.tick(ENGAGED_AFTER_MS);
    win.tick(ENGAGED_AFTER_MS * 3);
    expect(names()).toEqual(['page_engaged']);
  });

  it('counts only time the tab is visible', () => {
    const { win, names } = start();
    win.tick(6_000);
    win.document.visibilityState = 'hidden';
    document.dispatchEvent(new Event('visibilitychange'));
    win.tick(60_000);
    expect(names()).toEqual([]);
    win.document.visibilityState = 'visible';
    document.dispatchEvent(new Event('visibilitychange'));
    win.tick(3_999);
    expect(names()).toEqual([]);
    win.tick(1);
    expect(names()).toEqual(['page_engaged']);
  });

  it('a tap on a control (button, tab, link) is engagement at once', () => {
    const { names } = start();
    clickOn('<div role="tablist"><button type="button" role="tab"><span>Trade</span></button></div>', 'span');
    expect(names()).toEqual(['page_engaged']);
  });

  it('a tap on plain text is not engagement', () => {
    const { names } = start();
    clickOn('<p>just text</p>', 'p');
    expect(names()).toEqual([]);
  });

  it('a scroll past half the page is engagement, but not the app restoring a scroll on load', () => {
    const { win, names } = start();
    win.scrollY = 1500;
    window.dispatchEvent(new Event('scroll'));
    expect(names()).toEqual([]);
    win.tick(SCROLL_GRACE_MS);
    win.scrollY = 1100;
    window.dispatchEvent(new Event('scroll'));
    expect(names()).toEqual([]);
    win.scrollY = 1300;
    window.dispatchEvent(new Event('scroll'));
    expect(names()).toEqual(['page_engaged']);
  });

  it('a new page view starts over: engaged again only after new activity', () => {
    const { win, engagement, names } = start();
    win.tick(ENGAGED_AFTER_MS);
    engagement.pageView();
    win.tick(ENGAGED_AFTER_MS - 1);
    expect(names()).toEqual(['page_engaged']);
    win.tick(1);
    expect(names()).toEqual(['page_engaged', 'page_engaged']);
  });

  it('a link to another site is an outbound click, and only the name is recorded', () => {
    const { track, names } = start();
    clickOn('<a href="https://aescan.io/accounts/ak_2swhLkgBPeeADxVTAVCJnZLY5NZtCFiM93JxsEaMuC59euuFRQ" target="_blank"><b>explorer</b></a>', 'b');
    expect(names()).toEqual(['outbound_click', 'page_engaged']);
    track.mock.calls.forEach((call) => expect(call).toHaveLength(1));
  });

  it('an app link opened in a new tab is counted; the same link in this tab is not', () => {
    const { names } = start();
    clickOn('<a href="/trends/tokens/OTHER">token</a>', 'a', { ctrlKey: true });
    expect(names()).toEqual(['new_tab_open', 'page_engaged']);
    clickOn('<a href="/trends/tokens/OTHER">token</a>', 'a');
    expect(names()).toEqual(['new_tab_open', 'page_engaged']);
  });

  it('a middle click on an app link is a new tab', () => {
    const { names } = start();
    document.body.innerHTML = '<a href="/post/1">post</a>';
    document.querySelector('a')!.dispatchEvent(new MouseEvent('auxclick', { bubbles: true, button: 1 }));
    expect(names()).toEqual(['new_tab_open', 'page_engaged']);
  });

  it('stop() removes every listener', () => {
    const { win, engagement, names } = start();
    engagement.stop();
    clickOn('<button type="button">x</button>', 'button');
    win.tick(ENGAGED_AFTER_MS * 2);
    expect(names()).toEqual([]);
  });
});

describe('link classification', () => {
  it.each([
    ['https://x.com/superhero', 'external'],
    ['mailto:hi@superhero.com', 'external'],
    ['superhero://open', 'external'],
    ['/trends/tokens/WORD', 'internal'],
    ['https://superhero.com/post/1', 'internal'],
    ['#top', 'ignore'],
    ['', 'ignore'],
    // eslint-disable-next-line no-script-url
    ['javascript:void(0)', 'ignore'],
  ])('%s is %s', (href, kind) => {
    expect(classifyLink(href, BASE)).toBe(kind);
  });

  it('maps an open from code to its event', () => {
    expect(linkOpenEvent('https://t.me/share/url?url=x', true, BASE)).toBe('outbound_click');
    expect(linkOpenEvent('/trending/tokens/WORD', true, BASE)).toBe('new_tab_open');
    expect(linkOpenEvent('/trending/tokens/WORD', false, BASE)).toBeNull();
  });
});
