import { Buffer } from 'node:buffer';
import { act, renderHook } from '@testing-library/react';
import {
  afterEach, beforeEach, describe, expect, it, vi,
} from 'vitest';
import type { AddressLinkSignRequest } from '@/atoms/txQueueAtoms';
import { deriveSigner } from '@/features/wallet/derivation';
import { useProfile } from '@/hooks/useProfile';
import { buildAddressLinkMessage, type AddressLinkIntent } from '@/utils/addressLinkMessage';
import { AccountChangedError } from '@/utils/pinSigner';

const mockSubmitXAddressLink = vi.fn();
const mockUnclaimXAddressLink = vi.fn();
const mockSubmitXAddressLinkUnclaim = vi.fn();
const mockClaimSiteAddressLink = vi.fn();
const mockSubmitSiteAddressLink = vi.fn();
const mockUnclaimSiteAddressLink = vi.fn();
const mockSubmitSiteAddressLinkUnclaim = vi.fn();
const mockClaimBioAddressLink = vi.fn();
const mockSubmitBioAddressLink = vi.fn();
const mockUnclaimBioAddressLink = vi.fn();
const mockSubmitBioAddressLinkUnclaim = vi.fn();
const mockClaimPreferredAensNameAddressLink = vi.fn();
const mockSubmitPreferredAensNameAddressLink = vi.fn();
const mockUnclaimPreferredAensNameAddressLink = vi.fn();
const mockSubmitPreferredAensNameAddressLinkUnclaim = vi.fn();
const mockGetProfile = vi.fn();
const mockIssueProfileChallenge = vi.fn();
const mockUpdateProfile = vi.fn();
const mockSignMessage = vi.fn();
const mockSignAddressLink = vi.fn();
const mockWalletSigner = vi.fn();
const mockAddStaticAccount = vi.fn();
const mockConnectWallet = vi.fn();
const mockI18nT = vi.fn((key: string) => `translated:${key}`);

// The BIP39 test mnemonic's first account, as in derivation.goldenvector.test.ts.
const MNEMONIC = 'abandon abandon abandon abandon abandon abandon abandon abandon '
  + 'abandon abandon abandon about';
const ADDRESS = 'ak_21SBPc3yHP7bpQDvD1KMKzZZEgLtSXpDsK97LTjVwjiskra6Ka';

let mockActiveAccount = ADDRESS;

vi.mock('@/api/backend', () => ({
  SuperheroApi: {
    submitXAddressLink: (...args: any[]) => mockSubmitXAddressLink(...args),
    unclaimXAddressLink: (...args: any[]) => mockUnclaimXAddressLink(...args),
    submitXAddressLinkUnclaim: (...args: any[]) => mockSubmitXAddressLinkUnclaim(...args),
    claimSiteAddressLink: (...args: any[]) => mockClaimSiteAddressLink(...args),
    submitSiteAddressLink: (...args: any[]) => mockSubmitSiteAddressLink(...args),
    unclaimSiteAddressLink: (...args: any[]) => mockUnclaimSiteAddressLink(...args),
    submitSiteAddressLinkUnclaim: (...args: any[]) => mockSubmitSiteAddressLinkUnclaim(...args),
    claimBioAddressLink: (...args: any[]) => mockClaimBioAddressLink(...args),
    submitBioAddressLink: (...args: any[]) => mockSubmitBioAddressLink(...args),
    unclaimBioAddressLink: (...args: any[]) => mockUnclaimBioAddressLink(...args),
    submitBioAddressLinkUnclaim: (...args: any[]) => mockSubmitBioAddressLinkUnclaim(...args),
    claimPreferredAensNameAddressLink: (...args: any[]) => (
      mockClaimPreferredAensNameAddressLink(...args)
    ),
    submitPreferredAensNameAddressLink: (...args: any[]) => (
      mockSubmitPreferredAensNameAddressLink(...args)
    ),
    unclaimPreferredAensNameAddressLink: (...args: any[]) => (
      mockUnclaimPreferredAensNameAddressLink(...args)
    ),
    submitPreferredAensNameAddressLinkUnclaim: (...args: any[]) => (
      mockSubmitPreferredAensNameAddressLinkUnclaim(...args)
    ),
    getProfile: (...args: any[]) => mockGetProfile(...args),
    issueProfileChallenge: (...args: any[]) => mockIssueProfileChallenge(...args),
    updateProfile: (...args: any[]) => mockUpdateProfile(...args),
  },
}));

vi.mock('@/i18n', () => ({
  default: {
    t: (...args: any[]) => mockI18nT(...args),
  },
}));

vi.mock('@/hooks/useAeSdk', () => ({
  useAeSdk: () => ({
    activeAccount: mockActiveAccount,
    isActiveAccount: (address: string) => address === mockActiveAccount,
    sdk: {
      _accounts: { current: { [mockActiveAccount]: {} } },
      getContext: () => ({}),
    },
    staticAeSdk: {
      _accounts: { current: { [mockActiveAccount]: {} } },
      getContext: () => ({}),
    },
    addStaticAccount: (...args: any[]) => mockAddStaticAccount(...args),
    signMessage: mockSignMessage,
    signAddressLink: mockSignAddressLink,
  }),
}));

vi.mock('@/hooks/useWalletConnect', () => ({
  useWalletConnect: () => ({
    connectWallet: mockConnectWallet,
    walletConnected: true,
  }),
}));

const HOSTILE_MESSAGE = `unlink:${ADDRESS}:x:999`;
const X_CLAIM = {
  nonce: 5, value: 'hero_x', verification_token: 'token_x', message: HOSTILE_MESSAGE,
};

const emptyProfileAggregate = () => ({
  address: ADDRESS,
  public_name: null,
  profile: {
    fullname: '',
    bio: '',
    avatarurl: '',
    username: null,
    x_username: null,
    chain_name: null,
    display_source: null,
    chain_expires_at: null,
  },
});

describe('useProfile', () => {
  let wallet: ReturnType<typeof deriveSigner>;
  const signatureOf = async (text: string) => (
    Buffer.from(await wallet.signMessage(text)).toString('hex')
  );

  beforeEach(() => {
    vi.clearAllMocks();
    // The SDK checks Node buffers against Uint8Array, which jsdom supplies from another realm.
    vi.stubGlobal('Uint8Array', Object.getPrototypeOf(Buffer.prototype).constructor);
    wallet = deriveSigner(MNEMONIC, 0);
    mockActiveAccount = ADDRESS;
    mockI18nT.mockImplementation((key: string) => `translated:${key}`);
    mockGetProfile.mockResolvedValue(emptyProfileAggregate());
    mockIssueProfileChallenge.mockResolvedValue({
      challenge: 'profile-challenge',
      payload_hash: 'hash',
      expires_at: '2099-01-01T00:00:00Z',
      ttl_seconds: 300,
    });
    mockUpdateProfile.mockResolvedValue({ address: ADDRESS });
    mockAddStaticAccount.mockResolvedValue(undefined);
    mockSignMessage.mockResolvedValue('sig_profile_test');
    mockWalletSigner.mockImplementation(signatureOf);
    mockSignAddressLink.mockImplementation((intent: AddressLinkIntent) => (
      mockWalletSigner(buildAddressLinkMessage(intent))
    ));
    mockSubmitXAddressLink.mockResolvedValue({ txHash: 'th_x_link' });
    mockUnclaimXAddressLink.mockResolvedValue({ nonce: 7, message: HOSTILE_MESSAGE });
    mockSubmitXAddressLinkUnclaim.mockResolvedValue({ txHash: 'th_x_unlink' });
    mockClaimSiteAddressLink.mockResolvedValue({
      nonce: 6,
      value: 'hero.example',
      verification_token: 'token_site',
      message: HOSTILE_MESSAGE,
    });
    mockSubmitSiteAddressLink.mockResolvedValue({ txHash: 'th_site_link' });
    mockUnclaimSiteAddressLink.mockResolvedValue({ nonce: 8, message: HOSTILE_MESSAGE });
    mockSubmitSiteAddressLinkUnclaim.mockResolvedValue({ txHash: 'th_site_unlink' });
    mockClaimBioAddressLink.mockResolvedValue({
      nonce: 1,
      value: 'hello bio',
      verification_token: 'token_bio',
      message: HOSTILE_MESSAGE,
    });
    mockSubmitBioAddressLink.mockResolvedValue({ txHash: 'th_bio_link' });
    mockUnclaimBioAddressLink.mockResolvedValue({ nonce: 2, message: HOSTILE_MESSAGE });
    mockSubmitBioAddressLinkUnclaim.mockResolvedValue({ txHash: 'th_bio_unlink' });
    mockClaimPreferredAensNameAddressLink.mockResolvedValue({
      nonce: 3,
      value: 'hero.chain',
      verification_token: 'token_pref',
      message: HOSTILE_MESSAGE,
    });
    mockSubmitPreferredAensNameAddressLink.mockResolvedValue({ txHash: 'th_pref_link' });
    mockUnclaimPreferredAensNameAddressLink.mockResolvedValue({
      nonce: 4, value: 'hero.chain', message: HOSTILE_MESSAGE,
    });
    mockSubmitPreferredAensNameAddressLinkUnclaim.mockResolvedValue({ txHash: 'th_pref_unlink' });
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('updates profile via signed PATCH when avatar changes', async () => {
    mockGetProfile.mockResolvedValue({
      ...emptyProfileAggregate(),
      profile: {
        ...emptyProfileAggregate().profile,
        fullname: 'Name',
        avatarurl: 'https://old.test/a.png',
        username: 'old_name',
      },
    });

    const { result } = renderHook(() => useProfile(ADDRESS));

    await act(async () => {
      await result.current.setProfile({
        fullname: 'Name',
        bio: '',
        avatarurl: 'https://new.test/a.png',
        username: 'old_name',
      });
    });

    expect(mockIssueProfileChallenge).toHaveBeenCalledWith(ADDRESS, {
      avatarurl: 'https://new.test/a.png',
    });
    expect(mockSignMessage).toHaveBeenCalledWith(
      'profile-challenge',
      ADDRESS,
      expect.objectContaining({ request: expect.objectContaining({ type: 'profile-update' }) }),
    );
    expect(mockUpdateProfile).toHaveBeenCalledWith(ADDRESS, {
      avatarurl: 'https://new.test/a.png',
      challenge: 'profile-challenge',
      signature: 'sig_profile_test',
    });
  });

  it('updates username via signed PATCH when only username changes', async () => {
    mockGetProfile.mockResolvedValue({
      ...emptyProfileAggregate(),
      profile: {
        ...emptyProfileAggregate().profile,
        username: 'old_name',
      },
    });

    const { result } = renderHook(() => useProfile(ADDRESS));

    await act(async () => {
      await result.current.setProfile({
        fullname: '',
        bio: '',
        avatarurl: '',
        username: 'new_name',
      });
    });

    expect(mockIssueProfileChallenge).toHaveBeenCalledWith(ADDRESS, {
      username: 'new_name',
    });
    expect(mockUpdateProfile).toHaveBeenCalledTimes(1);
  });

  it('does not call profile PATCH when nothing changed', async () => {
    const { result } = renderHook(() => useProfile(ADDRESS));

    await act(async () => {
      await expect(result.current.setProfile({
        fullname: '',
        bio: '',
        avatarurl: '',
        username: '',
      })).resolves.toBeUndefined();
    });

    expect(mockIssueProfileChallenge).not.toHaveBeenCalled();
    expect(mockUpdateProfile).not.toHaveBeenCalled();
  });

  type Flow = (profile: ReturnType<typeof useProfile>) => Promise<unknown>;
  it.each<[string, Flow]>([
    ['completing an X link', (profile) => profile.completeXAddressLink(X_CLAIM)],
    ['linking a bio', (profile) => profile.linkBio({ bio: 'hello bio' })],
    ['linking a site', (profile) => profile.linkSite({ site: 'hero.example' })],
    ['linking a name', (profile) => profile.linkPreferredAensName({ chainName: 'hero.chain' })],
    ['unlinking X', (profile) => profile.unlinkXAccount()],
    ['unlinking the bio', (profile) => profile.unlinkBio()],
    ['unlinking the site', (profile) => profile.unlinkSite()],
    ['unlinking the name', (profile) => profile.unlinkPreferredAensName()],
  ])('refuses %s at once while another account is active', async (_name, run) => {
    mockActiveAccount = 'ak_other';
    const { result } = renderHook(() => useProfile(ADDRESS));

    await expect(run(result.current)).rejects.toThrow(AccountChangedError);

    expect(mockConnectWallet).not.toHaveBeenCalled();
    expect(mockAddStaticAccount).not.toHaveBeenCalled();
    [
      mockClaimBioAddressLink, mockClaimSiteAddressLink, mockClaimPreferredAensNameAddressLink,
      mockUnclaimXAddressLink, mockUnclaimBioAddressLink, mockUnclaimSiteAddressLink,
      mockUnclaimPreferredAensNameAddressLink, mockSignAddressLink,
    ].forEach((call) => expect(call).not.toHaveBeenCalled());
  });

  it('claims nothing when the wallet comes back on another account', async () => {
    mockActiveAccount = '';
    mockConnectWallet.mockImplementationOnce(async () => {
      mockActiveAccount = 'ak_other';
      return mockActiveAccount;
    });
    const { result } = renderHook(() => useProfile(ADDRESS));

    await expect(result.current.linkBio({ bio: 'hello bio' })).rejects.toThrow(AccountChangedError);

    expect(mockClaimBioAddressLink).not.toHaveBeenCalled();
  });

  it('says the wallet is not connected when the user declines to reconnect', async () => {
    mockActiveAccount = '';
    mockConnectWallet.mockResolvedValueOnce(null);
    const { result } = renderHook(() => useProfile(ADDRESS));

    await expect(result.current.linkBio({ bio: 'hello bio' }))
      .rejects.toThrow('translated:common.messages.walletNotConnected');

    expect(mockClaimBioAddressLink).not.toHaveBeenCalled();
  });

  it('reconnects a wallet that dropped out before it signs', async () => {
    const account = mockActiveAccount;
    mockActiveAccount = '';
    mockConnectWallet.mockImplementationOnce(async () => {
      mockActiveAccount = account;
      return account;
    });
    const { result } = renderHook(() => useProfile(ADDRESS));

    await expect(result.current.linkBio({ bio: 'hello bio' })).resolves.toBe('th_bio_link');
  });

  it('uses translated errors for missing X verification addresses', async () => {
    const { result } = renderHook(() => useProfile());

    await act(async () => {
      await expect(result.current.completeXAddressLink({
        nonce: 1,
        value: 'value',
        verification_token: 'token',
      })).rejects.toThrow('translated:common.messages.missingAddressForXVerification');
    });

    expect(mockI18nT).toHaveBeenCalledWith('common.messages.missingAddressForXVerification');
  });

  it('links a trimmed bio for the explicitly requested account', async () => {
    const { result } = renderHook(() => useProfile('ak_other_profile'));

    await act(async () => {
      const txHash = await result.current.linkBio({ address: ADDRESS, bio: ' \thello bio\n ' });
      expect(txHash).toBe('th_bio_link');
    });

    expect(mockClaimBioAddressLink).toHaveBeenCalledWith(ADDRESS, 'hello bio');
    expect(mockSubmitBioAddressLink).toHaveBeenCalledWith({
      address: ADDRESS,
      value: 'hello bio',
      nonce: 1,
      signature: await signatureOf(`link:${ADDRESS}:bio:hello bio:1`),
      verification_token: 'token_bio',
    });
  });

  it('unlinks bio via address-link unclaim flow', async () => {
    const { result } = renderHook(() => useProfile(ADDRESS));

    await act(async () => {
      const txHash = await result.current.unlinkBio();
      expect(txHash).toBe('th_bio_unlink');
    });

    expect(mockUnclaimBioAddressLink).toHaveBeenCalledWith(ADDRESS);
    expect(mockSubmitBioAddressLinkUnclaim).toHaveBeenCalledWith({
      address: ADDRESS,
      nonce: 2,
      signature: await signatureOf(`unlink:${ADDRESS}:bio:2`),
    });
  });

  it.each([
    ['  Hero.CHAIN  ', 'hero.chain'],
    ['  中文.CHAIN  ', '中文.chain'],
    ['  XN--FIQ228C.CHAIN  ', 'xn--fiq228c.chain'],
  ])('links the preferred AENS name %s using its normalized value', async (chainName, value) => {
    mockClaimPreferredAensNameAddressLink.mockResolvedValue({
      nonce: 3, value, verification_token: 'token_pref', message: HOSTILE_MESSAGE,
    });
    const { result } = renderHook(() => useProfile(ADDRESS));

    await act(async () => {
      const txHash = await result.current.linkPreferredAensName({ chainName });
      expect(txHash).toBe('th_pref_link');
    });

    const message = `link:${value}:prefaens:${value}:3`;
    expect(mockClaimPreferredAensNameAddressLink).toHaveBeenCalledWith(ADDRESS, value);
    expect(mockWalletSigner).toHaveBeenCalledExactlyOnceWith(message);
    expect(mockSubmitPreferredAensNameAddressLink).toHaveBeenCalledWith({
      address: ADDRESS,
      value,
      nonce: 3,
      signature: await signatureOf(message),
      verification_token: 'token_pref',
    });
  });

  it.each(['hero.chain', '中文.chain', 'xn--fiq228c.chain'])(
    'unlinks the preferred AENS name %s using the returned principal',
    async (value) => {
      mockUnclaimPreferredAensNameAddressLink.mockResolvedValue({
        nonce: 4, value, message: HOSTILE_MESSAGE,
      });
      const { result } = renderHook(() => useProfile(ADDRESS));

      await act(async () => {
        await expect(result.current.unlinkPreferredAensName()).resolves.toBe('th_pref_unlink');
      });

      const message = `unlink:${value}:prefaens:4`;
      expect(mockUnclaimPreferredAensNameAddressLink).toHaveBeenCalledWith(ADDRESS);
      expect(mockWalletSigner).toHaveBeenCalledExactlyOnceWith(message);
      expect(mockSubmitPreferredAensNameAddressLinkUnclaim).toHaveBeenCalledWith({
        address: ADDRESS, value, nonce: 4, signature: await signatureOf(message),
      });
    },
  );

  it('rejects a bio claim that differs from the requested bio', async () => {
    mockClaimBioAddressLink.mockResolvedValue({
      nonce: 1, value: 'unexpected bio', verification_token: 'token_bio',
    });
    const { result } = renderHook(() => useProfile(ADDRESS));

    await act(async () => {
      await expect(result.current.linkBio({ bio: 'hello bio' }))
        .rejects.toThrow('translated:common.messages.invalidLinkRequest');
    });

    expect(mockSignAddressLink).not.toHaveBeenCalled();
    expect(mockSubmitBioAddressLink).not.toHaveBeenCalled();
  });

  it.each([
    ['https://Example.com/', 'example.com'],
    ['HTTPS://Example.com/Blog///', 'example.com/blog'],
    ['https://example.com/page?q=1#test', 'example.com/page'],
    ['//example.com/path', 'example.com/path'],
    ['example.com', 'example.com'],
    ['  http://Example.com/Page/#test  ', 'example.com/page'],
  ])('claims %s as entered and signs its normalized value %s', async (site, value) => {
    const claim = { nonce: 6, value, verification_token: 'token_site' };
    mockClaimSiteAddressLink.mockResolvedValue(claim);
    const { result } = renderHook(() => useProfile(ADDRESS));

    await result.current.linkSite({ site });

    const message = `link:${ADDRESS}:site:${value}:6`;
    expect(mockClaimSiteAddressLink).toHaveBeenCalledExactlyOnceWith(ADDRESS, site.trim());
    expect(mockWalletSigner).toHaveBeenCalledExactlyOnceWith(message);
    expect(mockSubmitSiteAddressLink).toHaveBeenCalledExactlyOnceWith({
      ...claim, address: ADDRESS, signature: await signatureOf(message),
    });
  });

  it.each(['other.example/blog', 'example.com/other', 'Example.com/Blog'])(
    'refuses a substituted site claim of %s before signing or submitting',
    async (value) => {
      mockClaimSiteAddressLink.mockResolvedValue({ nonce: 6, value, verification_token: 'token_site' });
      const { result } = renderHook(() => useProfile(ADDRESS));

      await expect(result.current.linkSite({ site: 'https://Example.com/Blog/' }))
        .rejects.toThrow('translated:common.messages.invalidLinkRequest');

      expect(mockSignAddressLink).not.toHaveBeenCalled();
      expect(mockSubmitSiteAddressLink).not.toHaveBeenCalled();
    },
  );

  it('rejects a preferred-name claim that differs from the requested name', async () => {
    mockClaimPreferredAensNameAddressLink.mockResolvedValue({
      nonce: 3, value: 'other.chain', verification_token: 'token_pref',
    });
    const { result } = renderHook(() => useProfile(ADDRESS));

    await act(async () => {
      await expect(result.current.linkPreferredAensName({ chainName: 'Hero.chain' }))
        .rejects.toThrow('translated:common.messages.invalidLinkRequest');
    });

    expect(mockSignAddressLink).not.toHaveBeenCalled();
    expect(mockSubmitPreferredAensNameAddressLink).not.toHaveBeenCalled();
  });

  it.each([
    ['missing', { nonce: 4 }],
    ['empty', { nonce: 4, value: '' }],
    ['wrong type', { nonce: 4, value: 42 }],
    ['delimiter', { nonce: 4, value: 'a:b.chain' }],
  ])('rejects an invalid preferred-name unclaim (%s)', async (_, unclaim) => {
    mockUnclaimPreferredAensNameAddressLink.mockResolvedValue(unclaim);
    const { result } = renderHook(() => useProfile(ADDRESS));

    await act(async () => {
      await expect(result.current.unlinkPreferredAensName())
        .rejects.toThrow('translated:common.messages.invalidLinkRequest');
    });

    expect(mockWalletSigner).not.toHaveBeenCalled();
    expect(mockSubmitPreferredAensNameAddressLinkUnclaim).not.toHaveBeenCalled();
  });

  const submitters = {
    'address-link-x-submit': mockSubmitXAddressLink,
    'address-link-x-unclaim': mockSubmitXAddressLinkUnclaim,
    'address-link-bio-submit': mockSubmitBioAddressLink,
    'address-link-bio-unclaim': mockSubmitBioAddressLinkUnclaim,
    'address-link-site-submit': mockSubmitSiteAddressLink,
    'address-link-site-unclaim': mockSubmitSiteAddressLinkUnclaim,
    'address-link-prefaens-submit': mockSubmitPreferredAensNameAddressLink,
    'address-link-prefaens-unclaim': mockSubmitPreferredAensNameAddressLinkUnclaim,
  };
  it.each<[string, Flow, AddressLinkIntent, AddressLinkSignRequest, string]>([
    ['completes an X link', (profile) => profile.completeXAddressLink(X_CLAIM), {
      action: 'link', principal: ADDRESS, provider: 'x', value: 'hero_x', nonce: 5,
    }, {
      type: 'address-link-x-submit', address: ADDRESS, value: 'hero_x', nonce: 5, verification_token: 'token_x',
    }, `link:${ADDRESS}:x:hero_x:5`],
    ['links a bio', (profile) => profile.linkBio({ bio: 'hello bio' }), {
      action: 'link', principal: ADDRESS, provider: 'bio', value: 'hello bio', nonce: 1,
    }, {
      type: 'address-link-bio-submit', address: ADDRESS, value: 'hello bio', nonce: 1, verification_token: 'token_bio',
    }, `link:${ADDRESS}:bio:hello bio:1`],
    ['links a site', (profile) => profile.linkSite({ site: 'https://hero.example/' }), {
      action: 'link', principal: ADDRESS, provider: 'site', value: 'hero.example', nonce: 6,
    }, {
      type: 'address-link-site-submit', address: ADDRESS, value: 'hero.example', nonce: 6, verification_token: 'token_site',
    }, `link:${ADDRESS}:site:hero.example:6`],
    ['links a preferred name, keyed by the name', (profile) => profile.linkPreferredAensName({ chainName: 'hero.chain' }), {
      action: 'link', principal: 'hero.chain', provider: 'prefaens', value: 'hero.chain', nonce: 3,
    }, {
      type: 'address-link-prefaens-submit', address: ADDRESS, value: 'hero.chain', nonce: 3, verification_token: 'token_pref',
    }, 'link:hero.chain:prefaens:hero.chain:3'],
    ['unlinks X', (profile) => profile.unlinkXAccount(), {
      action: 'unlink', principal: ADDRESS, provider: 'x', nonce: 7,
    }, { type: 'address-link-x-unclaim', address: ADDRESS, nonce: 7 }, `unlink:${ADDRESS}:x:7`],
    ['unlinks the bio', (profile) => profile.unlinkBio(), {
      action: 'unlink', principal: ADDRESS, provider: 'bio', nonce: 2,
    }, { type: 'address-link-bio-unclaim', address: ADDRESS, nonce: 2 }, `unlink:${ADDRESS}:bio:2`],
    ['unlinks the site', (profile) => profile.unlinkSite(), {
      action: 'unlink', principal: ADDRESS, provider: 'site', nonce: 8,
    }, { type: 'address-link-site-unclaim', address: ADDRESS, nonce: 8 }, `unlink:${ADDRESS}:site:8`],
    ['unlinks the preferred name, keyed by the linked name', (profile) => profile.unlinkPreferredAensName(), {
      action: 'unlink', principal: 'hero.chain', provider: 'prefaens', nonce: 4,
    }, {
      type: 'address-link-prefaens-unclaim', address: ADDRESS, value: 'hero.chain', nonce: 4,
    }, 'unlink:hero.chain:prefaens:4'],
  ])('%s by signing the locally constructed message', async (_, run, intent, request, message) => {
    const { result } = renderHook(() => useProfile(ADDRESS));

    await act(async () => {
      await run(result.current);
    });

    expect(mockSignAddressLink).toHaveBeenCalledExactlyOnceWith(intent, ADDRESS, { request });
    expect(mockWalletSigner).toHaveBeenCalledExactlyOnceWith(message);
    const { type, ...payload } = request;
    expect(submitters[type]).toHaveBeenCalledExactlyOnceWith({
      ...payload,
      signature: await signatureOf(message),
    });
  });

  it('loads profile fields from API for getProfileOnChain', async () => {
    mockGetProfile.mockResolvedValue({
      address: ADDRESS,
      public_name: null,
      profile: {
        fullname: 'On API',
        bio: 'bio text',
        avatarurl: 'https://avatar.test/x.png',
        username: 'user1',
        x_username: null,
        chain_name: null,
        display_source: null,
        chain_expires_at: null,
      },
    });

    const { result } = renderHook(() => useProfile(ADDRESS));

    let profile: Awaited<ReturnType<typeof result.current.getProfileOnChain>> | undefined;
    await act(async () => {
      profile = await result.current.getProfileOnChain(ADDRESS);
    });

    expect(mockGetProfile).toHaveBeenCalledWith(ADDRESS);
    expect(mockAddStaticAccount).not.toHaveBeenCalled();
    expect(profile).toMatchObject({
      fullname: 'On API',
      bio: 'bio text',
      avatarurl: 'https://avatar.test/x.png',
      username: 'user1',
    });
  });
});
