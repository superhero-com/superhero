import {
  act, fireEvent, render, screen,
} from '@testing-library/react';
import { MemoryRouter, useNavigate } from 'react-router-dom';
import {
  afterEach, beforeEach, describe, expect, it, vi,
} from 'vitest';
import { routes } from '../../../routes';
import { setJourneyPage, track } from '../client';
import { useJourneyPageViews } from '../useJourneyPageViews';

// The real tracker is off under tests, so observe what reaches it.
vi.mock('../client', () => ({ setJourneyPage: vi.fn(), track: vi.fn() }));

const AK = 'ak_2swhLkgBPeeADxVTAVCJnZLY5NZtCFiM93JxsEaMuC59euuFRQ';

const App = () => {
  useJourneyPageViews(routes);
  const navigate = useNavigate();
  return (
    <>
      <button type="button" onClick={() => navigate(`/users/${AK}?tab=posts`)}>same page</button>
      <button type="button" onClick={() => navigate('/trends/tokens/WORD')}>token page</button>
      <button type="button" onClick={() => navigate(-1)}>back</button>
    </>
  );
};

// Page events only: taps on the test buttons also count as engagement.
const pageCalls = () => vi.mocked(track).mock.calls.filter(([name]) => name !== 'page_engaged');

beforeEach(() => {
  vi.mocked(track).mockClear();
  vi.mocked(setJourneyPage).mockClear();
});

describe('useJourneyPageViews', () => {
  it('reports each page by its route pattern, once per path', () => {
    render(
      <MemoryRouter initialEntries={[`/users/${AK}`]}>
        <App />
      </MemoryRouter>,
    );
    expect(setJourneyPage).toHaveBeenLastCalledWith('/users/:address');
    expect(pageCalls()).toEqual([
      ['page_view', { page: '/users/:address' }],
      ['profile_view', { page: '/users/:address' }],
    ]);

    fireEvent.click(screen.getByRole('button', { name: 'same page' }));
    expect(pageCalls()).toHaveLength(2);

    fireEvent.click(screen.getByRole('button', { name: 'token page' }));
    expect(vi.mocked(setJourneyPage).mock.calls).toEqual([
      ['/users/:address'],
      ['/trends/tokens/:tokenName'],
    ]);
    expect(pageCalls().slice(2)).toEqual([
      ['page_view', { page: '/trends/tokens/:tokenName' }],
      ['token_view', { page: '/trends/tokens/:tokenName' }],
    ]);
  });

  const walletConnectedCalls = () => vi.mocked(track).mock.calls
    .filter(([name]) => name === 'wallet_connected');

  it('counts the return from a deep-link connect once, without the address', () => {
    render(
      <MemoryRouter initialEntries={[`/?address=${AK}&networkId=ae_mainnet`]}>
        <App />
      </MemoryRouter>,
    );
    expect(walletConnectedCalls()).toEqual([['wallet_connected']]);
    expect(JSON.stringify(vi.mocked(track).mock.calls)).not.toContain(AK);

    fireEvent.click(screen.getByRole('button', { name: 'token page' }));
    expect(walletConnectedCalls()).toHaveLength(1);

    fireEvent.click(screen.getByRole('button', { name: 'back' }));
    expect(walletConnectedCalls()).toHaveLength(1);
  });

  it.each([
    ['an address alone', `/?address=${AK}`],
    ['something that is not an account', '/?address=nope&networkId=ae_mainnet'],
  ])('does not count %s as a connection', (_name, url) => {
    render(
      <MemoryRouter initialEntries={[url]}>
        <App />
      </MemoryRouter>,
    );
    expect(walletConnectedCalls()).toEqual([]);
  });
});

describe('useJourneyPageViews engagement', () => {
  const engagedCalls = () => vi.mocked(track).mock.calls.filter(([name]) => name === 'page_engaged');
  afterEach(() => { vi.useRealTimers(); });

  it('sends page_engaged once per page view: on a tap, or after 10 s on the page', () => {
    vi.useFakeTimers();
    render(
      <MemoryRouter initialEntries={['/trends/tokens/WORD']}>
        <App />
      </MemoryRouter>,
    );
    act(() => { vi.advanceTimersByTime(9_999); });
    expect(engagedCalls()).toEqual([]);
    act(() => { vi.advanceTimersByTime(1); });
    expect(engagedCalls()).toEqual([['page_engaged']]);

    // Next page: a bounce sends nothing until there is activity again.
    fireEvent.click(screen.getByRole('button', { name: 'same page' }));
    expect(engagedCalls()).toHaveLength(1);
    act(() => { vi.advanceTimersByTime(10_000); });
    expect(engagedCalls()).toHaveLength(2);
    expect(vi.mocked(track).mock.calls.every((call) => call.length <= 2)).toBe(true);
  });
});
