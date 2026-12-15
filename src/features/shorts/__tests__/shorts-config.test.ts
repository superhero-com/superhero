import {
  afterEach, expect, it, vi,
} from 'vitest';

vi.mock('@/config', () => ({ API_BASE_URL: 'https://api.example/' }));
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.resetModules(); });
it('uses the application API and one independent media origin', async () => {
  vi.stubEnv('VITE_SHORTS_SERVICE_URL', 'https://media.example/');
  const { SHORTS_API, request } = await import('../api');
  const { shortsMediaUrl } = await import('../shorts-media');
  expect(SHORTS_API).toBe('https://api.example');
  expect(shortsMediaUrl('clip', 'poster.jpg')).toBe('https://media.example/videos/clip/poster.jpg');
  const fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) });
  vi.stubGlobal('fetch', fetch);
  await request('/config');
  expect(fetch).toHaveBeenCalledWith('https://api.example/api/shorts/config', expect.any(Object));
});
