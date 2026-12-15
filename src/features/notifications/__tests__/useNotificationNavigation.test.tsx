import { act, render, screen } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import {
  afterEach, beforeEach, describe, expect, it, vi,
} from 'vitest';

import { useNotificationNavigation } from '../useNotificationNavigation';

type Listener = (event: MessageEvent) => void;
let listeners: Set<Listener>;

const Page = () => {
  useNotificationNavigation();
  const { pathname, search } = useLocation();
  return <p data-testid="at">{pathname + search}</p>;
};

/** What the notifications worker posts, with the port it waits on for the answer. */
function fromWorker(data: unknown, withPort = true) {
  const answer = { postMessage: vi.fn() };
  const event = { data, ports: withPort ? [answer] : [] } as unknown as MessageEvent;
  act(() => listeners.forEach((listener) => listener(event)));
  return answer;
}

beforeEach(() => {
  listeners = new Set();
  Object.defineProperty(navigator, 'serviceWorker', {
    configurable: true,
    value: {
      addEventListener: (_type: string, listener: Listener) => listeners.add(listener),
      removeEventListener: (_type: string, listener: Listener) => listeners.delete(listener),
    },
  });
});

afterEach(() => {
  delete (navigator as unknown as { serviceWorker?: unknown }).serviceWorker;
});

describe('useNotificationNavigation', () => {
  it('routes a click the worker hands over, and answers that it did', () => {
    render(<MemoryRouter initialEntries={['/chat']}><Page /></MemoryRouter>);
    const answer = fromWorker({ type: 'superhero:navigate', path: '/chat/nearby?from=push' });
    expect(screen.getByTestId('at')).toHaveTextContent('/chat/nearby?from=push');
    expect(answer.postMessage).toHaveBeenCalledWith(true);
  });

  it.each([
    ['another origin', { type: 'superhero:navigate', path: 'https://evil.example/x' }],
    ['a scheme-relative path', { type: 'superhero:navigate', path: '//evil.example/x' }],
    ['another message', { type: 'superhero:push-subscription-changed', path: '/wallet' }],
    ['no path', { type: 'superhero:navigate' }],
  ])('leaves %s to the worker', (_name, data) => {
    render(<MemoryRouter initialEntries={['/chat']}><Page /></MemoryRouter>);
    const answer = fromWorker(data);
    expect(screen.getByTestId('at')).toHaveTextContent('/chat');
    expect(answer.postMessage).not.toHaveBeenCalled();
  });

  it('routes nothing without a port to answer on, and stops listening once gone', () => {
    const { unmount } = render(<MemoryRouter initialEntries={['/chat']}><Page /></MemoryRouter>);
    fromWorker({ type: 'superhero:navigate', path: '/wallet' }, false);
    expect(screen.getByTestId('at')).toHaveTextContent('/chat');
    unmount();
    expect(listeners.size).toBe(0);
  });
});
