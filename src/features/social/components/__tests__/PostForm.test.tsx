import React from 'react';
import {
  fireEvent, render, screen, waitFor,
} from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  afterEach, beforeEach, describe, expect, it, vi,
} from 'vitest';

import { createSigningSdk, requestSignature } from '@/__tests__/helpers/signingSdk';
import { AccountChangedError } from '@/utils/pinSigner';
import { imageRequest } from '@/features/profile-images/api';
import { uploadProfileImage } from '@/features/profile-images/direct-upload';
import {
  TransactionNotificationProvider,
  useTransactionNotification,
} from '../../../transaction-notification/transaction-notification.context';
import {
  clearPendingTransactions,
  listPendingTransactions,
} from '../../../pending-transactions/store';
import PostForm from '../PostForm';

const mockInitializeContractTyped = vi.fn();
const mockGetById = vi.fn();
const mockSearchAccounts = vi.fn();
const mockListTokens = vi.fn();
let wallet: ReturnType<typeof createSigningSdk>;
const account = vi.hoisted(() => ({ current: 'ak_author' }));

vi.mock('@/features/profile-images/useImageSession', () => ({
  useImageSession: () => ({ activeAccount: account.current, current: account, authenticate: async () => ({ address: 'ak_author', token: 'session' }) }),
}));
vi.mock('@/features/social/utils/postImages', async (original) => ({
  ...await original<typeof import('@/features/social/utils/postImages')>(),
  compressPostImage: vi.fn(async (file) => new Blob([file.name])),
}));
vi.mock('@/features/profile-images/direct-upload', () => ({ uploadProfileImage: vi.fn() }));
vi.mock('@/features/profile-images/api', async (original) => ({
  ...await original<typeof import('@/features/profile-images/api')>(), imageRequest: vi.fn(),
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) => {
      if (key === 'social.post') return 'Post';
      if (key === 'social.posting') return 'Posting';
      if (key === 'social.postReply') return 'Post Reply';
      if (key === 'social.emoji') return 'Emoji';
      if (key === 'social.gif') return 'GIF';
      if (key === 'social.moreSoon') return 'More soon';
      if (key === 'social.postNeedsToInclude') return `Needs ${String(options?.hashtag || '')}`;
      if (key === 'social.add') return 'Add';
      if (key === 'forms.connectWalletToPost') return 'Connect wallet to post';
      if (key === 'aria.media') return 'media';
      return key;
    },
    i18n: { dir: () => 'ltr' },
  }),
}));

vi.mock('../../../../components/AeButton', () => ({
  default: ({ children, ...props }: any) => <button type="button" {...props}>{children}</button>,
}));

vi.mock('../../../../components/ConnectWalletButton', () => ({
  ConnectWalletButton: (props: any) => <button type="button" {...props}>Connect</button>,
}));

vi.mock('../../../../@components/Address/AddressAvatarWithChainName', () => ({
  AddressAvatarWithChainName: () => <div data-testid="avatar" />,
}));

vi.mock('../GifSelectorDialog', () => ({
  GifSelectorDialog: () => null,
}));

vi.mock('../../../../hooks/useAeSdk', () => ({
  useAeSdk: () => ({
    sdk: wallet.sdk,
    isActiveAccount: (address: string) => address === account.current,
  }),
}));

vi.mock('../../../../hooks/useAccount', () => ({
  useAccount: () => ({
    activeAccount: account.current,
  }),
}));

// The composer reads the collection charset for the mention picker; isolate the
// unit test from the factory-schema loader (it fetches via AppService).
vi.mock('../../../../hooks/useCommunityFactory', () => ({
  useHashtagAllowedChars: () => '',
}));

vi.mock('../../../../libs/initializeContractTyped', () => ({
  initializeContractTyped: (...args: any[]) => mockInitializeContractTyped(...args),
}));

vi.mock('../../../../api/generated', () => ({
  PostsService: {
    getById: (...args: any[]) => mockGetById(...args),
  },
  AccountsService: { searchAccounts: (...args: any[]) => mockSearchAccounts(...args) },
  // TokenTagOptionsBar reads the live collection alphabet, which loads the factory schema.
  AppService: {
    getFactory: vi.fn().mockResolvedValue({ address: 'ct_factory' }),
  },
}));

vi.mock('@/api/backend', () => ({
  SuperheroApi: { listTokens: (...args: any[]) => mockListTokens(...args) },
}));

vi.mock('../../../../config', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../../../../config')>();
  return {
    ...mod,
    CONFIG: {
      ...mod.CONFIG,
      CONTRACT_V3_ADDRESS: 'ct_tip',
    },
  };
});

const ErrorNotification = () => {
  const { notificationState } = useTransactionNotification();
  return notificationState.status === 'error' ? <p>{notificationState.message}</p> : null;
};

describe('PostForm', () => {
  let queryClient: QueryClient;

  beforeEach(() => {
    vi.clearAllMocks();
    sessionStorage.clear();
    account.current = 'ak_author';
    wallet = createSigningSdk('ak_author');
    clearPendingTransactions();
    URL.createObjectURL = vi.fn(() => `blob:${Math.random()}`);
    URL.revokeObjectURL = vi.fn();
    vi.mocked(uploadProfileImage).mockImplementation(async (blob) => `bafy${await blob.text()}`);
    vi.mocked(imageRequest).mockImplementation(async (_path, body: any) => ({ media: body.cids.map((cid: string) => `ipfs:superhero:images:${cid}`) }));

    queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
      },
    });

    const matchMedia = vi.fn().mockImplementation(() => ({
      matches: true,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }));

    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      value: matchMedia,
    });

    Object.defineProperty(window, 'requestAnimationFrame', {
      writable: true,
      value: (cb: FrameRequestCallback) => {
        cb(0);
        return 0;
      },
    });

    Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
      configurable: true,
      value: () => ({
        font: '',
        measureText: () => ({ width: 0 }),
      }),
    });

    mockInitializeContractTyped.mockResolvedValue({
      post_without_tip: vi.fn().mockResolvedValue({ decodedResult: 'th_post' }),
    });

    mockGetById.mockResolvedValue({
      id: 'th_post_v3',
      content: '#NANCY hello world',
      sender_address: 'ak_author',
      media: [],
      total_comments: 0,
      tx_hash: 'th_post',
      topics: ['#nancy'],
    });
  });

  it('keeps a guest post and local photos on connection without signing or uploading', () => {
    account.current = '';
    const composer = () => (
      <QueryClientProvider client={queryClient}>
        <TransactionNotificationProvider>
          <PostForm />
        </TransactionNotificationProvider>
      </QueryClientProvider>
    );
    const view = render(composer());
    const field = screen.getByRole('textbox');
    fireEvent.change(field, { target: { value: 'Join us #MUSIC' } });
    const files = [new File(['image'], 'gig.png', { type: 'image/png' })];
    fireEvent.change(screen.getByLabelText('social.images.choose'), { target: { files } });
    fireEvent.submit(field.closest('form')!);
    expect(screen.queryByRole('button', { name: 'Post' })).toBeNull();
    account.current = 'ak_author';
    view.rerender(composer());
    expect(screen.getByRole('textbox')).toHaveValue('Join us #MUSIC');
    expect(screen.getAllByAltText('social.images.preview')).toHaveLength(1);
    expect(screen.getAllByRole('button', { name: 'Post' })[0]).toBeEnabled();
    expect(uploadProfileImage).not.toHaveBeenCalled();
    expect(mockInitializeContractTyped).not.toHaveBeenCalled();
    expect(wallet.prompts).toEqual([]);
  });

  it('publishes four images with an optional empty caption, then clears the previews when mined', async () => {
    const publish = vi.fn().mockResolvedValue({ decodedResult: '99', hash: 'th_images' });
    mockInitializeContractTyped.mockResolvedValue({ post_without_tip: publish });
    mockGetById.mockRejectedValue(new Error('Not indexed yet'));
    render(
      <QueryClientProvider client={queryClient}>
        <TransactionNotificationProvider>
          <PostForm />
        </TransactionNotificationProvider>
      </QueryClientProvider>,
    );
    const files = Array.from({ length: 4 }, (_, i) => new File([`image ${i}`], `photo${i}.png`, { type: 'image/png' }));
    fireEvent.change(screen.getByLabelText('social.images.choose'), { target: { files } });
    expect(screen.getAllByAltText('social.images.preview')).toHaveLength(4);
    fireEvent.submit(screen.getByRole('textbox').closest('form')!);
    await waitFor(() => expect(publish).toHaveBeenCalledWith('', files.map((file) => `ipfs:superhero:images:bafy${file.name}`)));
    await waitFor(() => expect(screen.queryAllByAltText('social.images.preview')).toHaveLength(0));
    expect(uploadProfileImage).toHaveBeenCalledTimes(4);
    expect(imageRequest).toHaveBeenCalledWith('/attachments', { cids: files.map((file) => `bafy${file.name}`) }, 'session', expect.any(AbortSignal));
    expect(URL.revokeObjectURL).toHaveBeenCalledTimes(4);
  });

  it('keeps images after an upload failure and never asks to publish an incomplete post', async () => {
    vi.mocked(uploadProfileImage).mockRejectedValue(new Error('Upload interrupted'));
    render(
      <QueryClientProvider client={queryClient}>
        <TransactionNotificationProvider>
          <PostForm />
        </TransactionNotificationProvider>
      </QueryClientProvider>,
    );
    fireEvent.change(screen.getByLabelText('social.images.choose'), { target: { files: [new File(['image'], 'photo.png', { type: 'image/png' })] } });
    fireEvent.submit(screen.getByRole('textbox').closest('form')!);
    await waitFor(() => expect(uploadProfileImage).toHaveBeenCalledOnce());
    await waitFor(() => expect(screen.getAllByRole('button', { name: 'Post' })[0]).not.toBeDisabled());
    expect(mockInitializeContractTyped).not.toHaveBeenCalled();
    expect(screen.getAllByAltText('social.images.preview')).toHaveLength(1);
    fireEvent.click(screen.getByLabelText('social.images.remove'));
    expect(screen.queryAllByAltText('social.images.preview')).toHaveLength(0);
  });

  it('says the account changed, and drops the images, when it does during the upload', async () => {
    // Fails as `fetch` does once its signal aborts.
    vi.mocked(uploadProfileImage).mockImplementation((...args) => new Promise((_, reject) => {
      const signal = args[6]!;
      signal.addEventListener('abort', () => reject(signal.reason));
    }));
    const page = () => (
      <QueryClientProvider client={queryClient}>
        <TransactionNotificationProvider>
          <PostForm />
          <ErrorNotification />
        </TransactionNotificationProvider>
      </QueryClientProvider>
    );
    const { rerender } = render(page());
    fireEvent.change(screen.getByLabelText('social.images.choose'), { target: { files: [new File(['image'], 'photo.png', { type: 'image/png' })] } });
    fireEvent.submit(screen.getByRole('textbox').closest('form')!);
    await waitFor(() => expect(uploadProfileImage).toHaveBeenCalledOnce());

    wallet.switchTo('ak_other');
    account.current = 'ak_other';
    rerender(page());

    expect(await screen.findByText(new AccountChangedError().message)).toBeInTheDocument();
    expect(screen.queryAllByAltText('social.images.preview')).toHaveLength(0);
    expect(mockInitializeContractTyped).not.toHaveBeenCalled();
  });

  it('asks no other account to sign the post when the wallet switches before it is asked', async () => {
    mockInitializeContractTyped.mockImplementation(async (sdk) => {
      wallet.switchTo('ak_other');
      return { post_without_tip: () => requestSignature(sdk) };
    });
    render(
      <QueryClientProvider client={queryClient}>
        <TransactionNotificationProvider>
          <PostForm />
          <ErrorNotification />
        </TransactionNotificationProvider>
      </QueryClientProvider>,
    );
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Hello' } });
    fireEvent.submit(screen.getByRole('textbox').closest('form')!);

    expect(await screen.findByText(new AccountChangedError().message)).toBeInTheDocument();
    expect(wallet.prompts).toEqual([]);
  });

  it('keeps the parent comment payload when using the integrated reply appearance', async () => {
    const publish = vi.fn().mockResolvedValue({ decodedResult: 'th_reply' });
    mockInitializeContractTyped.mockResolvedValue({ post_without_tip: publish });
    render(
      <QueryClientProvider client={queryClient}>
        <TransactionNotificationProvider>
          <PostForm
            isPost={false}
            postId="42_v3"
            appearance="integrated"
            showMediaFeatures={false}
          />
        </TransactionNotificationProvider>
      </QueryClientProvider>,
    );
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'A reply to the original post.' } });
    fireEvent.submit(screen.getByRole('textbox').closest('form')!);
    await waitFor(() => expect(publish).toHaveBeenCalledWith('A reply to the original post.', ['comment:42_v3']));
  });

  it.each(['en', null])('updates only eligible feed caches when the indexed language is %s', async (language) => {
    mockGetById.mockResolvedValue({
      ...(await mockGetById()), language,
    });
    const onSuccess = vi.fn();
    const onPostCreated = vi.fn();

    const latestKey = ['posts', {
      limit: 10,
      sortBy: 'latest',
      search: '',
      filterBy: 'all',
    }];
    queryClient.setQueryData(latestKey, {
      pageParams: [1],
      pages: [{
        items: [{ id: 'existing-post', tx_hash: 'th_existing' }],
        meta: { currentPage: 1, totalPages: 1 },
      }],
    });
    const filteredKeys = ['en', 'ar'].map((code) => ['posts', { sortBy: 'latest', language: code }]);
    filteredKeys.forEach((key) => queryClient.setQueryData(key, {
      pageParams: [1], pages: [{ items: [], meta: { currentPage: 1, totalPages: 1 } }],
    }));
    queryClient.setQueryData(['topic-posts', 'nancy'], {
      pageParams: [1],
      pages: [{
        items: [{ id: 'existing-topic-post' }],
        meta: { currentPage: 1, totalPages: 1, totalItems: 1 },
      }],
    });

    render(
      <QueryClientProvider client={queryClient}>
        <TransactionNotificationProvider>
          <PostForm
            onSuccess={onSuccess}
            onPostCreated={onPostCreated}
            requiredHashtag="#nancy"
            showMediaFeatures={false}
          />
        </TransactionNotificationProvider>
      </QueryClientProvider>,
    );

    fireEvent.change(screen.getByRole('textbox'), {
      target: { value: '#NANCY hello world' },
    });
    const form = screen.getByRole('textbox').closest('form');
    expect(form).toBeTruthy();
    fireEvent.submit(form!);

    await waitFor(() => {
      expect(onSuccess).toHaveBeenCalledTimes(1);
    });

    expect(onPostCreated).toHaveBeenCalledTimes(1);
    expect(mockGetById).toHaveBeenCalledWith({ id: 'th_post_v3' });

    const latestFeed = queryClient.getQueryData<any>(latestKey);
    expect(latestFeed.pages[0].items[0]).toEqual(expect.objectContaining({
      id: 'th_post_v3',
      tx_hash: 'th_post',
    }));

    expect(queryClient.getQueryData<any>(filteredKeys[0]).pages[0].items)
      .toHaveLength(language === 'en' ? 1 : 0);
    expect(queryClient.getQueryData<any>(filteredKeys[1]).pages[0].items).toHaveLength(0);
    const topicFeed = queryClient.getQueryData<any>(['topic-posts', 'nancy']).pages[0];
    expect(topicFeed.items[0]).toEqual(expect.objectContaining({
      id: 'th_post_v3',
      tx_hash: 'th_post',
    }));
    expect(topicFeed.meta.totalItems).toBe(2);
    // Already indexed: nothing left to wait for.
    expect(listPendingTransactions({ kind: 'create_post' })).toEqual([]);
  });

  describe('mentions', () => {
    const FAN = 'ak_2bhQHRQCzfgiw5QYnNmoFiza9ZZ4iSQCrEG46pJjZfXRQ7P9x8';
    const NAMELESS = 'ak_2gRYBK9pjUwB7AmAn45enyZy38fQUSgYHRPiTJnDYj8iJuJ4NG';
    const publish = vi.fn();

    beforeEach(() => {
      publish.mockReset().mockResolvedValue({ decodedResult: 'th_post' });
      mockInitializeContractTyped.mockResolvedValue({ post_without_tip: publish });
      mockSearchAccounts.mockImplementation(async ({ q }: { q: string }) => [
        { address: FAN, chain_name: 'fan.chain' }, { address: NAMELESS, chain_name: null },
      ].filter((item) => `${item.chain_name} ${item.address}`.includes(q)));
      mockListTokens.mockResolvedValue({
        items: [{ name: 'AE-FANS', symbol: 'AE-FANS' }, { name: 'BAD.NAME', symbol: 'BAD.NAME' }],
      });
      render(
        <QueryClientProvider client={queryClient}>
          <TransactionNotificationProvider>
            <PostForm showMediaFeatures={false} />
          </TransactionNotificationProvider>
        </QueryClientProvider>,
      );
    });

    const composer = () => screen.getByRole<HTMLTextAreaElement>('textbox');
    /** Types at the end of the text, where the caret stays. */
    const type = (text: string) => fireEvent.change(composer(), {
      target: { value: text, selectionStart: text.length, selectionEnd: text.length },
    });
    const publishedText = async () => {
      fireEvent.submit(composer().closest('form')!);
      await waitFor(() => expect(publish).toHaveBeenCalledOnce());
      return publish.mock.calls[0][0];
    };

    it('shows the picked name while writing and publishes the account address', async () => {
      type('Thanks @fan');
      fireEvent.mouseDown(await screen.findByRole('option', { name: /fan\.chain/ }));

      expect(composer()).toHaveValue('Thanks @fan.chain ');
      expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
      type('Thanks @fan.chain for this');
      expect(await publishedText()).toBe(`Thanks [account:${FAN}] for this`);
    });

    it('picks with the keyboard, without sending the post', async () => {
      type('Thanks @ak_');
      await screen.findByRole('listbox');
      fireEvent.keyDown(composer(), { key: 'ArrowDown' });
      fireEvent.keyDown(composer(), { key: 'Enter' });

      expect(publish).not.toHaveBeenCalled();
      expect(await publishedText()).toBe(`Thanks [account:${NAMELESS}]`);
    });

    it('publishes a name that was typed but not picked as plain text', async () => {
      type('Thanks @fan');
      await screen.findByRole('listbox');
      fireEvent.keyDown(composer(), { key: 'Escape' });

      expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
      expect(await publishedText()).toBe('Thanks @fan');
    });

    it('tags a token by name, and offers only names that work as a tag', async () => {
      type('Buying #');
      const usable = await screen.findByRole('option', { name: /AE-FANS/ });
      expect(screen.getAllByRole('option')).toEqual([usable]);
      fireEvent.mouseDown(usable);

      expect(await publishedText()).toBe('Buying #AE-FANS');
    });

    it('refuses a mention whose address no longer fits the post', async () => {
      const text = `${'a'.repeat(250)} @fan`;
      type(text);
      fireEvent.mouseDown(await screen.findByRole('option', { name: /fan\.chain/ }));

      expect(composer()).toHaveValue(text);
      expect(await publishedText()).toBe(text);
    });
  });

  describe('before the backend has it', () => {
    beforeEach(() => {
      clearPendingTransactions();
      mockInitializeContractTyped.mockResolvedValue({
        post_without_tip: vi.fn().mockResolvedValue({ decodedResult: '42', hash: 'th_mined' }),
      });
      mockGetById.mockRejectedValue(new Error('Not found'));
    });

    afterEach(() => {
      clearPendingTransactions();
    });

    const renderForm = (props: Record<string, unknown>) => render(
      <QueryClientProvider client={queryClient}>
        <TransactionNotificationProvider>
          <PostForm
            showMediaFeatures={false}
            {...props}
          />
        </TransactionNotificationProvider>
      </QueryClientProvider>,
    );

    const submit = (value: string) => {
      fireEvent.change(screen.getByRole('textbox'), { target: { value } });
      fireEvent.submit(screen.getByRole('textbox').closest('form')!);
    };

    it.each([false, true])('submits once and retains the pending post with compactMobile=%s', async (compactMobile) => {
      const onSuccess = vi.fn();
      const { container } = renderForm({ onSuccess, requiredHashtag: '#nancy', compactMobile });
      const mobilePost = container.querySelector<HTMLButtonElement>('.post-composer__mobile-submit button[type="submit"]')!;
      expect(mobilePost).toBeDisabled();
      fireEvent.change(screen.getByRole('textbox'), { target: { value: '#NANCY gm' } });
      expect(mobilePost).toBeEnabled();
      fireEvent.click(mobilePost);
      await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));

      const latestKey = ['posts', {
        limit: 10, sortBy: 'latest', search: '', filterBy: 'all',
      }];
      const [newest] = queryClient.getQueryData<any>(latestKey).pages[0].items;
      expect(newest).toEqual(expect.objectContaining({
        id: '42_v3', content: '#NANCY gm', tx_hash: 'th_mined',
      }));
      const [pending] = listPendingTransactions({ kind: 'create_post' });
      expect(pending).toEqual(expect.objectContaining({
        account: 'ak_author', txHash: 'th_mined', step: 'confirmed',
      }));
      expect(pending.meta).toEqual(expect.objectContaining({ postId: '42_v3', topic: '#nancy' }));
      expect(JSON.parse(pending.meta.post!))
        .toEqual(expect.objectContaining({ id: '42_v3', content: '#NANCY gm' }));
    });

    it('offers to schedule a post, never a reply', () => {
      const { unmount } = renderForm({});
      // One for each layout of the composer; CSS shows one of them.
      expect(screen.getAllByRole('button', { name: 'schedule.options' })).not.toHaveLength(0);
      unmount();
      renderForm({ isPost: false, postId: '7' });
      expect(screen.queryByRole('button', { name: 'schedule.options' })).not.toBeInTheDocument();
    });

    it('does the same for a reply, under its parent', async () => {
      const onCommentAdded = vi.fn();
      renderForm({ isPost: false, postId: '7', onCommentAdded });
      submit('nice');
      await waitFor(() => expect(onCommentAdded).toHaveBeenCalledTimes(1));

      expect(queryClient.getQueryData<any>(['comment-replies', '7_v3'])).toEqual([
        expect.objectContaining({ id: '42_v3', content: 'nice' }),
      ]);
      const [pending] = listPendingTransactions({ kind: 'create_comment' });
      expect(pending.meta).toEqual(expect.objectContaining({ postId: '42_v3', parentId: '7_v3' }));
    });
  });
});
