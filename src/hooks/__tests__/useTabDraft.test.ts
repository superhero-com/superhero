import { act, renderHook } from '@testing-library/react';
import {
  beforeEach, describe, expect, it, vi,
} from 'vitest';
import { useTabDraft } from '../useTabDraft';

const useEditor = ({ account = '', scope = 'music' }: { account?: string; scope?: string }) => (
  useTabDraft(scope, account, { body: '' }, (d) => typeof d.body === 'string')
);

describe('tab drafts', () => {
  beforeEach(() => sessionStorage.clear());

  it('moves a guest draft to its first wallet only and clears it on submission', () => {
    const view = renderHook(useEditor, { initialProps: { account: '', scope: 'music' } });
    act(() => view.result.current.update({ body: 'Friday gig' }));
    expect(view.result.current.saved).toBe(true);
    view.unmount();
    const next = renderHook(useEditor, { initialProps: { account: '', scope: 'music' } });
    expect(next.result.current.value.body).toBe('Friday gig');
    next.rerender({ account: 'alice', scope: 'music' });
    expect(next.result.current.value.body).toBe('Friday gig');
    next.rerender({ account: 'bob', scope: 'music' });
    expect(next.result.current.value.body).toBe('');
    next.rerender({ account: 'alice', scope: 'art' });
    expect(next.result.current.value.body).toBe('');
    next.rerender({ account: 'alice', scope: 'music' });
    expect(next.result.current.value.body).toBe('Friday gig');
    act(() => next.result.current.discard());
    next.unmount();
    expect(sessionStorage).toHaveLength(0);
  });

  it('keeps both buffers if this wallet already has work in progress', () => {
    const view = renderHook(useEditor, { initialProps: { account: 'alice' } });
    act(() => view.result.current.update({ body: 'Monday' }));
    view.rerender({ account: '' });
    expect(view.result.current.value.body).toBe('');
    act(() => view.result.current.update({ body: 'Tuesday' }));
    view.rerender({ account: 'alice' });
    expect(view.result.current.value.body).toBe('Tuesday');
    act(() => view.result.current.discard());
    view.unmount();
    const restored = renderHook(useEditor, { initialProps: { account: 'alice' } });
    expect(restored.result.current.value.body).toBe('Monday');
  });

  it('retains the in-memory draft on connection if storage is blocked', () => {
    const storage = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    try {
      const view = renderHook(useEditor, { initialProps: { account: '' } });
      act(() => view.result.current.update({ body: 'Stay here' }));
      expect(view.result.current.saved).toBe(false);
      view.rerender({ account: 'alice' });
      expect(view.result.current.value.body).toBe('Stay here');
    } finally {
      storage.mockRestore();
    }
  });
});
