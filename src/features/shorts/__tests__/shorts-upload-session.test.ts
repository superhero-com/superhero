import {
  afterEach, expect, it, vi,
} from 'vitest';
import { request, ShortsApiError } from '../api';
import {
  transferUpload, uploadResumeKey, waitForPreparedShort, type UploadSession,
} from '../shorts-upload-session';

const queued: UploadSession = {
  id: 'owned', parts: [0], partSize: 1024, expires: 1000, complete: false, status: 'queued',
};
const ready = {
  ...queued, complete: true, status: 'ready' as const, video: { id: 'owned' } as UploadSession['video'],
};
function options(read = vi.fn<() => Promise<UploadSession>>().mockResolvedValue(ready)) {
  const abort = new AbortController();
  return {
    uploadId: queued.id,
    read,
    assertCurrent: vi.fn(),
    onStatus: vi.fn(),
    signal: abort.signal,
    abort,
  };
}
afterEach(() => vi.useRealTimers());

it('follows queued and processing states to the same ready video using only status reads', async () => {
  vi.useFakeTimers();
  const opts = options(vi.fn().mockResolvedValueOnce({ ...queued, status: 'processing' }).mockResolvedValue(ready));
  const result = waitForPreparedShort(queued, opts);
  await vi.runAllTimersAsync();
  expect(await result).toEqual(ready.video);
  expect(opts.read).toHaveBeenCalledTimes(2);
  expect(opts.onStatus.mock.calls.map(([status]) => status)).toEqual(['queued', 'processing']);
});

it('recovers from temporary status-read failures without replaying any mutation', async () => {
  vi.useFakeTimers();
  const opts = options(vi.fn().mockRejectedValueOnce(new TypeError('offline'))
    .mockRejectedValueOnce(new ShortsApiError('busy', 503)).mockResolvedValue(ready));
  const result = waitForPreparedShort(queued, opts);
  await vi.runAllTimersAsync();
  expect(await result).toEqual(ready.video);
  expect(opts.read).toHaveBeenCalledTimes(3);
});

it('resumes status reads after HTML and empty gateway errors', async () => {
  const fetchStatus = vi.fn()
    .mockResolvedValueOnce(new Response('<html>Unavailable</html>', { status: 503 }))
    .mockResolvedValueOnce(new Response(null, { status: 429 }))
    .mockResolvedValueOnce(Response.json(ready));
  vi.stubGlobal('fetch', fetchStatus);
  const opts = options(vi.fn(() => request<UploadSession>('/uploads/owned')));
  const prepared = waitForPreparedShort(queued, { ...opts, intervalMs: 1 });
  await expect(prepared).resolves.toEqual(ready.video);
  expect(fetchStatus).toHaveBeenCalledTimes(3);
  fetchStatus.mock.calls.forEach(([url, init]) => {
    expect(url).toMatch(/\/uploads\/owned$/);
    expect(init.method).toBe('GET');
  });
});

it('preserves a gateway retry hint and keeps successful responses strictly JSON', async () => {
  vi.stubGlobal('fetch', vi.fn()
    .mockResolvedValueOnce(new Response(null, { status: 429, headers: { 'Retry-After': '5' } }))
    .mockResolvedValueOnce(new Response('invalid JSON')));
  await expect(request('/uploads/owned')).rejects.toMatchObject({
    name: 'ShortsApiError', status: 429, message: 'Request failed (429)', retryAfter: '5',
  });
  await expect(request('/uploads/owned')).rejects.toBeInstanceOf(SyntaxError);
});

it('stops polling on account change, abort and authentication expiry', async () => {
  vi.useFakeTimers();
  const changed = options();
  const work = waitForPreparedShort(queued, changed);
  changed.assertCurrent.mockImplementation(() => { throw new Error('Wallet changed'); });
  const denied = expect(work).rejects.toThrow('Wallet changed');
  await vi.runAllTimersAsync(); await denied;
  expect(changed.read).not.toHaveBeenCalled();
  const aborted = options();
  const stopped = waitForPreparedShort(queued, aborted);
  const abortResult = expect(stopped).rejects.toMatchObject({ name: 'AbortError' });
  aborted.abort.abort(); await abortResult;
  await vi.runAllTimersAsync(); expect(aborted.read).not.toHaveBeenCalled();
  const expired = options(vi.fn().mockRejectedValue(new ShortsApiError('sign in', 401)));
  const expiry = expect(waitForPreparedShort(queued, expired))
    .rejects.toMatchObject({ status: 401 });
  await vi.runAllTimersAsync(); await expiry;
  expect(expired.read).toHaveBeenCalledTimes(1);
});

it('does not accept mismatched results, failed preparation or endless waiting as a publishable video', async () => {
  await expect(waitForPreparedShort(ready, { ...options(), uploadId: 'different-upload' })).rejects.toThrow('did not match');
  await expect(waitForPreparedShort({ ...ready, video: { id: 'another' } as UploadSession['video'] }, options())).rejects.toThrow('has not finished');
  await expect(waitForPreparedShort({ ...queued, status: 'failed', error: 'Choose a valid file' }, options())).rejects.toThrow('Choose a valid file');
  vi.useFakeTimers();
  const opts = options(vi.fn().mockResolvedValue(queued));
  const result = expect(waitForPreparedShort(queued, { ...opts, timeoutMs: 2500 })).rejects.toThrow('video is saved');
  await vi.runAllTimersAsync(); await result;
  expect(opts.read).toHaveBeenCalledTimes(3);
});

it('namespaces saved upload IDs by API, network, contract and wallet', () => {
  const scope = ['https://api.example.com', 'ae_uat', 'ct_contract', 'ak_creator'];
  const key = uploadResumeKey(...scope as [string, string, string, string]);
  for (let i = 0; i < scope.length; i += 1) {
    const changed = [...scope]; changed[i] += '-other';
    expect(uploadResumeKey(...changed as [string, string, string, string])).not.toBe(key);
  }
});

const partial: UploadSession = {
  ...queued, status: 'uploading', parts: [0], partSize: 4,
};
const transfer = () => ({
  ...options(),
  progress: vi.fn(),
  onReconnect: vi.fn(),
  send: vi.fn(),
  finish: vi.fn().mockResolvedValue(queued),
});

it('recovers after a long outage, counting confirmed bytes and skipping an acknowledged part', async () => {
  vi.useFakeTimers();
  const opts = transfer();
  opts.send.mockRejectedValueOnce(new TypeError('response lost'));
  opts.read.mockRejectedValue(new TypeError('offline'));
  const result = transferUpload(partial, new Blob(['123456789']), opts);
  await vi.advanceTimersByTimeAsync(90000);
  expect(opts.progress).toHaveBeenLastCalledWith(44);
  expect(opts.onReconnect).toHaveBeenLastCalledWith(true);
  opts.read.mockResolvedValue({ ...partial, parts: [0, 1] });
  window.dispatchEvent(new Event('online'));
  await expect(result).resolves.toEqual(queued);
  expect(opts.send.mock.calls.map(([index, part]) => [index, part.size])).toEqual([[1, 4], [2, 1]]);
  expect(opts.progress).toHaveBeenLastCalledWith(100);
  expect(opts.finish).toHaveBeenCalledTimes(1);
  expect(opts.onReconnect).toHaveBeenLastCalledWith(false);
});

it('retries a missing part and recovers an accepted finish without submitting twice', async () => {
  vi.useFakeTimers();
  const opts = transfer();
  opts.send.mockRejectedValueOnce(new TypeError('disconnected'));
  opts.read.mockResolvedValueOnce(partial).mockResolvedValue(queued);
  opts.finish.mockRejectedValueOnce(new TypeError('response lost'));
  const result = transferUpload(partial, new Blob(['12345']), opts);
  await vi.runAllTimersAsync();
  await expect(result).resolves.toEqual(queued);
  expect(opts.send.mock.calls.map(([index]) => index)).toEqual([1, 1]);
  expect(opts.finish).toHaveBeenCalledTimes(1);
});

it('cancels reconnect on wallet change and stops on expired credentials', async () => {
  vi.useFakeTimers();
  const opts = transfer();
  opts.send.mockRejectedValueOnce(new TypeError('offline'));
  const result = transferUpload(partial, new Blob(['12345']), opts);
  await vi.advanceTimersByTimeAsync(0);
  opts.abort.abort();
  window.dispatchEvent(new Event('online'));
  await expect(result).rejects.toMatchObject({ name: 'AbortError' });
  expect(opts.read).not.toHaveBeenCalled();
  const expired = transfer();
  expired.send.mockRejectedValue(new ShortsApiError('expired', 401));
  await expect(transferUpload(partial, new Blob(['12345']), expired)).rejects.toThrow('expired');
  expect(expired.read).not.toHaveBeenCalled();
});
