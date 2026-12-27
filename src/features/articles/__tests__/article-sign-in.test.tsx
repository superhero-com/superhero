import {
  fireEvent, render, screen, waitFor, within,
} from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { HelmetProvider } from 'react-helmet-async';
import { MemoryRouter } from 'react-router-dom';
import {
  afterEach, beforeEach, expect, it, vi,
} from 'vitest';
import { createSigningSdk } from '@/__tests__/helpers/signingSdk';
import { CONFIG } from '@/config';
import { changeLanguage } from '@/i18n';
import ArticleEditor from '../ArticleEditor';

const COVER = `bafy${'c'.repeat(55)}`;
const DOCUMENT = `bafy${'b'.repeat(55)}`;

const mocks = vi.hoisted(() => ({
  sdk: {} as object,
  signMessage: vi.fn(),
  send: vi.fn(),
  upload: vi.fn(),
}));

vi.mock('@/hooks/useAeSdk', () => ({
  useAeSdk: () => ({
    activeAccount: 'ak_writer',
    sdk: mocks.sdk,
    signMessage: mocks.signMessage,
    isActiveAccount: () => true,
  }),
}));
vi.mock('../share-post', async (original) => ({
  ...await original<typeof import('../share-post')>(), sendArticle: mocks.send,
}));
vi.mock('@/features/profile-images/direct-upload', () => ({ uploadProfileImage: mocks.upload }));
vi.mock('@/features/profile-images/crop', () => ({ exportImageCrop: async () => new Blob(['cropped']) }));
vi.mock('react-easy-crop', async () => {
  const { useEffect } = await import('react');
  const Cropper = ({ onCropAreaChange }: { onCropAreaChange: (p: object, a: object) => void }) => {
    useEffect(() => { onCropAreaChange({}, {}); }, [onCropAreaChange]);
    return null;
  };
  return { default: Cropper };
});

/** The two APIs the editor talks to, by the end of each path. */
const answers: Record<string, (body: Record<string, string>) => object> = {
  '/profile-media/config': () => ({
    enabled: true, network: CONFIG.NETWORK, contract: 'ct_media', origin: window.location.origin, posts: {},
  }),
  '/auth/challenge': ({ address }) => {
    const id = 'a'.repeat(48);
    const expiresAt = Date.now() + 60_000;
    return {
      id,
      expiresAt,
      message: `Superhero post images\nOrigin: ${window.location.origin}\nNetwork: ${CONFIG.NETWORK}\nContract: ct_media\nAddress: ${address}\nNonce: ${id}\nExpires: ${new Date(expiresAt).toISOString()}\nAllow image uploads for 30 minutes. Publishing a post requires a separate signature. No tokens are transferred.`,
    };
  },
  '/auth/verify': () => ({ token: 'session', address: 'ak_writer', expiresAt: Date.now() + 1_800_000 }),
  '/attachments': () => ({ media: [`ipfs:superhero:images:${COVER}`] }),
  '/articles/config': () => ({ enabled: true, network: CONFIG.NETWORK }),
  '/articles/documents': ({ cover }) => ({
    cid: DOCUMENT,
    reference: `ipfs:superhero:articles:${DOCUMENT}`,
    content: 'Title\n\nText',
    media: [`ipfs:superhero:articles:${DOCUMENT}`, cover],
  }),
};

beforeEach(() => {
  changeLanguage('en');
  window.scrollTo = vi.fn();
  mocks.sdk = Object.assign(createSigningSdk('ak_writer').sdk, {
    getNodeInfo: async () => ({ nodeNetworkId: CONFIG.NETWORK }),
  });
  mocks.signMessage.mockResolvedValue('sg_message');
  mocks.upload.mockResolvedValue(COVER);
  vi.stubGlobal('createImageBitmap', async () => ({ width: 2400, height: 1600, close: () => {} }));
  URL.createObjectURL = () => 'blob:cover';
  URL.revokeObjectURL = () => {};
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
    const path = Object.keys(answers).find((end) => url.endsWith(end));
    if (!path) throw new Error(`Unexpected request: ${url}`);
    return Response.json(answers[path](JSON.parse((init.body as string) ?? '{}')));
  }));
});
afterEach(() => vi.clearAllMocks());

it('takes one sign-in for the cover and the article', async () => {
  render(
    <HelmetProvider>
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter><ArticleEditor /></MemoryRouter>
      </QueryClientProvider>
    </HelmetProvider>,
  );
  const image = new File(['x'], 'cover.png', { type: 'image/png' });
  fireEvent.change(screen.getByLabelText('Choose a cover image'), { target: { files: [image] } });
  fireEvent.click(await screen.findByRole('button', { name: 'Use this cover' }));
  await screen.findByRole('button', { name: 'Replace' });
  expect(mocks.signMessage).toHaveBeenCalledOnce();

  fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Title' } });
  fireEvent.change(screen.getByRole('textbox', { name: 'Article' }), { target: { value: 'Text' } });
  fireEvent.click(screen.getByRole('button', { name: 'Publish' }));
  fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Publish' }));

  await waitFor(() => expect(mocks.send).toHaveBeenCalledOnce());
  expect(mocks.send.mock.calls[0][2].document.media[1]).toBe(`ipfs:superhero:images:${COVER}`);
  expect(mocks.signMessage).toHaveBeenCalledOnce();
});
