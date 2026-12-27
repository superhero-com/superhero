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
import { readDraft } from '../drafts';

const COVER = `bafy${'c'.repeat(55)}`;
let mediaOrigin: string;
let expire = false;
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
    enabled: true, network: CONFIG.NETWORK, contract: 'ct_media', origin: mediaOrigin, posts: {},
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
    media: [`ipfs:superhero:articles:${DOCUMENT}`, ...(cover ? [cover] : [])],
  }),
};

beforeEach(() => {
  window.localStorage.clear();
  mediaOrigin = window.location.origin;
  expire = false;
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
    if (path === '/articles/documents' && expire) {
      expire = false;
      return Response.json({ message: 'Internal detail' }, { status: 401 });
    }
    if (!path) throw new Error(`Unexpected request: ${url}`);
    return Response.json(answers[path](JSON.parse((init.body as string) ?? '{}')));
  }));
});
afterEach(() => vi.clearAllMocks());

function editor() {
  return render(
    <HelmetProvider>
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter><ArticleEditor /></MemoryRouter>
      </QueryClientProvider>
    </HelmetProvider>,
  );
}

function write() {
  fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Title' } });
  fireEvent.change(screen.getByRole('textbox', { name: 'Article' }), { target: { value: 'Text' } });
}

async function publish() {
  fireEvent.click(screen.getByRole('button', { name: 'Publish' }));
  fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Publish' }));
}

it('takes one sign-in for the cover and the article', async () => {
  editor();
  const image = new File(['x'], 'cover.png', { type: 'image/png' });
  fireEvent.change(screen.getByLabelText('Choose a cover image'), { target: { files: [image] } });
  fireEvent.click(await screen.findByRole('button', { name: 'Use this cover' }));
  await screen.findByRole('button', { name: 'Replace' });
  expect(mocks.signMessage).toHaveBeenCalledOnce();

  write();
  await publish();

  await waitFor(() => expect(mocks.send).toHaveBeenCalledOnce());
  expect(mocks.send.mock.calls[0][2].document.media[1]).toBe(`ipfs:superhero:images:${COVER}`);
  expect(mocks.signMessage).toHaveBeenCalledOnce();
});

it('keeps the draft on a preview, with no challenge, upload or auto-redirect', async () => {
  mediaOrigin = 'https://superhero.com';
  const view = editor();
  write();
  const target = await screen.findByRole('link', { name: 'Open live editor' });
  expect(target).toHaveAttribute('href', 'https://superhero.com/articles/new');
  expect(target).toHaveAttribute('rel', 'noopener noreferrer');
  expect(screen.queryByRole('button', { name: 'Publish' })).toBeNull();
  expect(screen.queryByLabelText('Choose a cover image')).toBeNull();
  expect(screen.getByRole('button', { name: 'Copy article' })).toBeEnabled();
  fireEvent.submit(view.container.querySelector('form')!);
  fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
  expect(readDraft('ak_writer')).toMatchObject({ title: 'Title', body: 'Text' });
  expect(vi.mocked(fetch).mock.calls.every(([url]) => String(url).endsWith('/config'))).toBe(true);
  expect(mocks.signMessage).not.toHaveBeenCalled();
  expect(mocks.send).not.toHaveBeenCalled();

  view.unmount();
  mediaOrigin = window.location.origin;
  editor();
  expect(screen.getByLabelText('Title')).toHaveValue('Title');
  await publish();
  await waitFor(() => expect(mocks.send).toHaveBeenCalledOnce());
});

it('rechecks the site before signing and never links to an arbitrary server-supplied origin', async () => {
  editor();
  write();
  mediaOrigin = 'https://superhero.com.example.org';
  await publish();
  expect(await screen.findByRole('alert')).toHaveTextContent('Publishing and uploads aren’t enabled');
  expect(screen.queryByRole('link', { name: 'Open live editor' })).toBeNull();
  expect(mocks.signMessage).not.toHaveBeenCalled();
  expect(mocks.send).not.toHaveBeenCalled();
  expect(readDraft('ak_writer')?.body).toBe('Text');
});

it('requests fresh verification on retry after a revoked session without posting twice', async () => {
  expire = true;
  editor();
  write();
  await publish();
  expect(await screen.findByRole('alert')).toHaveTextContent('Your upload session expired');
  expect(mocks.send).not.toHaveBeenCalled();
  expect(mocks.signMessage).toHaveBeenCalledOnce();
  await publish();
  await waitFor(() => expect(mocks.send).toHaveBeenCalledOnce());
  expect(mocks.signMessage).toHaveBeenCalledTimes(2);
});
