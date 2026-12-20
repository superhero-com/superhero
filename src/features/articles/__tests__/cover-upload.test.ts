import {
  beforeEach, describe, expect, it, vi,
} from 'vitest';

const mocks = vi.hoisted(() => ({
  upload: vi.fn(),
  request: vi.fn(),
}));

vi.mock('@/features/profile-images/direct-upload', () => ({ uploadProfileImage: mocks.upload }));
vi.mock('@/features/profile-images/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/features/profile-images/api')>();
  return { ...actual, imageRequest: mocks.request };
});
vi.mock('../config', () => ({ ARTICLES_DEMO: false }));

const CID = `bafy${'a'.repeat(55)}`;
const session = { address: 'ak_writer', token: 'session-token' };

async function run() {
  const { uploadArticleCover } = await import('../cover-upload');
  return uploadArticleCover(new Blob(['x']), {
    authenticate: async () => session as never,
    isCurrent: () => true,
    onProgress: () => {},
    signal: new AbortController().signal,
  });
}

describe('uploadArticleCover', () => {
  beforeEach(() => {
    mocks.upload.mockReset().mockResolvedValue(CID);
    mocks.request.mockReset().mockResolvedValue({ media: [`ipfs:superhero:images:${CID}`] });
  });

  it('uploads the cover as a post image, the type the API accepts', async () => {
    await run();
    expect(mocks.upload).toHaveBeenCalledWith(
      expect.any(Blob),
      'post',
      session.address,
      session.token,
      expect.any(Function),
      expect.any(Function),
      expect.any(AbortSignal),
      expect.any(Function),
    );
  });

  it('keeps the cover with /attachments so cleanup does not remove it', async () => {
    const url = await run();
    expect(mocks.request).toHaveBeenCalledWith('/attachments', { cids: [CID] }, session.token, expect.any(AbortSignal));
    expect(url).toMatch(/^https:/);
  });

  it('fails when the API does not keep the cover', async () => {
    mocks.request.mockResolvedValue({ media: [] });
    await expect(run()).rejects.toThrow('Invalid image attachment response.');
  });
});
