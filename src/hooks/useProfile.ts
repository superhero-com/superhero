import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
} from 'react';
import {
  type AddressLinkClaimResponse,
  type ProfileAggregate,
  type XAddressLinkClaimResponse,
  SuperheroApi,
} from '@/api/backend';
import type { AddressLinkProvider } from '@/atoms/txQueueAtoms';
import { signAndVerifyAddressLink, signAndVerifyLinkMessage } from '@/utils/signLinkMessage';
import { invalidLinkRequest } from '@/utils/addressLinkMessage';
import { normalizeName } from '@/utils/chainNames';
import {
  normalizeAddress,
  sdkHasAccount,
} from '@/utils/walletSdk';
import i18n from '@/i18n';
import { useAeSdk } from './useAeSdk';
import { useWalletReconnect } from './useWalletReconnect';
import { useWalletConnect } from './useWalletConnect';

type SetProfileInput = {
  fullname: string;
  bio: string;
  avatarurl: string;
  username?: string;
  chainName?: string;
  chainExpiresAt?: number | null;
};

// Match the API's normalizeSite so the signed value comes from the user's input.
const normalizeSiteLinkValue = (value: string) => value
  .trim()
  .replace(/^https?:\/\//i, '')
  .replace(/^\/\//, '')
  .split(/[?#]/)[0]
  .replace(/\/+$/, '')
  .toLowerCase();

export function useProfile(targetAddress?: string) {
  const {
    activeAccount,
    aeSdk,
    sdk,
    staticAeSdk,
    addStaticAccount,
    signMessage,
    signAddressLink,
  } = useAeSdk();
  const {
    connectWallet,
    walletConnected,
  } = useWalletConnect();
  const activeAccountRef = useRef<string | undefined>(activeAccount);

  useEffect(() => {
    activeAccountRef.current = activeAccount;
  }, [activeAccount]);

  const waitForWalletReconnect = useWalletReconnect({
    activeAccount,
    targetAddress,
    signerSdks: [staticAeSdk, sdk],
    walletConnected,
    restoreAccount: addStaticAccount,
    defaultTimeoutMs: 25_000,
  });

  const canEdit = useMemo(
    () => !!activeAccount && (!targetAddress || targetAddress === activeAccount),
    [activeAccount, targetAddress],
  );

  const ensureWalletReadyForMessageSigning = useCallback(async (expectedAddress: string) => {
    if (!expectedAddress?.startsWith('ak_')) {
      throw new Error('Missing address for wallet signature');
    }

    const matchesExpectedAddress = (candidate?: string | null) => (
      normalizeAddress(candidate) === normalizeAddress(expectedAddress)
    );
    const hasExpectedSigner = () => (
      sdkHasAccount(aeSdk, expectedAddress)
      || sdkHasAccount(staticAeSdk, expectedAddress)
      || sdkHasAccount(sdk, expectedAddress)
      || matchesExpectedAddress(activeAccountRef.current)
    );

    if (hasExpectedSigner()) return;

    if (!walletConnected || !sdkHasAccount(aeSdk, expectedAddress)) {
      await connectWallet();
    }

    const startedAt = Date.now();
    while (Date.now() - startedAt < 10_000) {
      if (hasExpectedSigner()) return;
      // eslint-disable-next-line no-await-in-loop
      await new Promise((resolve) => {
        window.setTimeout(resolve, 250);
      });
    }

    throw new Error(i18n.t('common.messages.walletAccountMismatchX'));
  }, [aeSdk, connectWallet, sdk, staticAeSdk, walletConnected]);

  const getProfile = useCallback(async (address?: string): Promise<ProfileAggregate | null> => {
    try {
      const addr = (address || targetAddress || activeAccount) as string | undefined;
      if (!addr) return null;
      return await SuperheroApi.getProfile(addr);
    } catch {
      return null;
    }
  }, [targetAddress, activeAccount]);

  /** Profile fields from GET /api/profile (legacy name kept for callers). */
  const getProfileOnChain = useCallback(async (address?: string): Promise<{
    fullname: string;
    bio: string;
    avatarurl: string;
    username?: string | null;
    x_username?: string | null;
    chain_name?: string | null;
    display_source?: unknown;
    chain_expires_at?: number | null;
  } | null> => {
    try {
      const aggregate = await getProfile(address);
      const profile = aggregate?.profile;
      if (!profile) return null;
      const chainExpiresAt = profile.chain_expires_at != null
        ? Number(profile.chain_expires_at)
        : null;
      return {
        fullname: profile.fullname ?? '',
        bio: profile.bio ?? '',
        avatarurl: profile.avatarurl ?? '',
        username: profile.username ?? null,
        x_username: profile.x_username ?? null,
        chain_name: profile.chain_name ?? null,
        display_source: profile.display_source,
        chain_expires_at: Number.isFinite(chainExpiresAt) && chainExpiresAt > 0
          ? chainExpiresAt
          : null,
      };
    } catch {
      return null;
    }
  }, [getProfile]);

  const setProfile = useCallback(async (data: SetProfileInput): Promise<string | undefined> => {
    const connectedAddress = await waitForWalletReconnect(targetAddress);
    const target = targetAddress || connectedAddress;
    await ensureWalletReadyForMessageSigning(target);

    const current = await getProfileOnChain(target);
    const payload: {
      fullname?: string;
      bio?: string;
      avatarurl?: string;
      username?: string;
    } = {};
    const nextFullname = data.fullname ?? '';
    const nextAvatar = data.avatarurl ?? '';
    const normalizedUsername = normalizeName(data.username || '');
    const currentUsername = normalizeName(current?.username || '');

    if (nextFullname !== (current?.fullname ?? '')) payload.fullname = nextFullname;
    if (nextAvatar !== (current?.avatarurl ?? '')) payload.avatarurl = nextAvatar;
    if (normalizedUsername !== currentUsername) payload.username = normalizedUsername;
    /** Bio is linked via address-links; do not PATCH bio from this entrypoint. */

    if (!Object.keys(payload).length) return undefined;

    const { challenge } = await SuperheroApi.issueProfileChallenge(target, payload);
    const signature = await signAndVerifyLinkMessage(target, signMessage, challenge, {
      request: {
        type: 'profile-update',
        address: target,
        payload,
        message: challenge,
      },
    });
    await SuperheroApi.updateProfile(target, {
      ...payload,
      challenge,
      signature,
    });
    return undefined;
  }, [
    ensureWalletReadyForMessageSigning,
    getProfileOnChain,
    signMessage,
    targetAddress,
    waitForWalletReconnect,
  ]);

  const signProfileLink = useCallback(async (
    provider: AddressLinkProvider,
    address: string,
    value: string,
    { nonce, verification_token: verificationToken }: AddressLinkClaimResponse,
  ) => {
    const payload = {
      address, value, nonce, verification_token: verificationToken,
    };
    // The contract checks AENS ownership using the name as the principal.
    const principal = provider === 'prefaens' ? value : address;
    const signature = await signAndVerifyAddressLink(address, signAddressLink, {
      action: 'link', principal, provider, value, nonce,
    }, { type: `address-link-${provider}-submit`, ...payload });
    return { ...payload, signature };
  }, [signAddressLink]);

  const signAccountUnlink = useCallback(async (
    provider: Exclude<AddressLinkProvider, 'prefaens'>,
    address: string,
    nonce: number,
  ) => {
    const payload = { address, nonce };
    const signature = await signAndVerifyAddressLink(address, signAddressLink, {
      action: 'unlink', principal: address, provider, nonce,
    }, { type: `address-link-${provider}-unclaim`, ...payload });
    return { ...payload, signature };
  }, [signAddressLink]);

  const completeXAddressLink = useCallback(async (claim: XAddressLinkClaimResponse) => {
    if (!targetAddress) {
      throw new Error(i18n.t('common.messages.missingAddressForXVerification'));
    }
    await addStaticAccount(targetAddress);
    await ensureWalletReadyForMessageSigning(targetAddress);
    const payload = await signProfileLink('x', targetAddress, claim.value, claim);
    const res = await SuperheroApi.submitXAddressLink(payload);
    return res.txHash;
  }, [
    addStaticAccount,
    ensureWalletReadyForMessageSigning,
    signProfileLink,
    targetAddress,
  ]);

  const linkBio = useCallback(async (params: {
    address?: string;
    bio: string;
  }) => {
    const target = params.address || targetAddress;
    if (!target) {
      throw new Error(i18n.t('common.messages.missingAddressForBioLink'));
    }
    const value = params.bio.trim();
    if (!value) {
      throw new Error(i18n.t('common.messages.bioRequiredToLink'));
    }
    await addStaticAccount(target);
    await ensureWalletReadyForMessageSigning(target);
    const claim = await SuperheroApi.claimBioAddressLink(target, value);
    if (claim?.value !== value) throw invalidLinkRequest();
    const payload = await signProfileLink('bio', target, value, claim);
    const res = await SuperheroApi.submitBioAddressLink(payload);
    return res.txHash;
  }, [
    addStaticAccount,
    ensureWalletReadyForMessageSigning,
    signProfileLink,
    targetAddress,
  ]);

  const linkSite = useCallback(async (params: {
    address?: string;
    site: string;
  }) => {
    const target = params.address || targetAddress;
    if (!target) {
      throw new Error(i18n.t('common.messages.missingAddressForSiteLink'));
    }
    const site = params.site.trim();
    if (!site) {
      throw new Error(i18n.t('common.messages.siteRequiredToLink'));
    }
    await addStaticAccount(target);
    await ensureWalletReadyForMessageSigning(target);
    const claim = await SuperheroApi.claimSiteAddressLink(target, site);
    const value = normalizeSiteLinkValue(site);
    if (claim?.value !== value) throw invalidLinkRequest();
    const payload = await signProfileLink('site', target, value, claim);
    const res = await SuperheroApi.submitSiteAddressLink(payload);
    return res.txHash;
  }, [
    addStaticAccount,
    ensureWalletReadyForMessageSigning,
    signProfileLink,
    targetAddress,
  ]);

  const linkPreferredAensName = useCallback(async (params: {
    address?: string;
    chainName: string;
  }) => {
    const target = params.address || targetAddress;
    if (!target) {
      throw new Error(i18n.t('common.messages.missingAddressForPreferredNameLink'));
    }
    const value = normalizeName(params.chainName);
    if (!value) {
      throw new Error(i18n.t('common.messages.preferredNameRequiredToLink'));
    }
    await addStaticAccount(target);
    await ensureWalletReadyForMessageSigning(target);
    const claim = await SuperheroApi.claimPreferredAensNameAddressLink(target, value);
    if (claim?.value !== value) throw invalidLinkRequest();
    const payload = await signProfileLink('prefaens', target, value, claim);
    const res = await SuperheroApi.submitPreferredAensNameAddressLink(payload);
    return res.txHash;
  }, [
    addStaticAccount,
    ensureWalletReadyForMessageSigning,
    signProfileLink,
    targetAddress,
  ]);

  const unlinkPreferredAensName = useCallback(async (address?: string) => {
    const target = address || targetAddress;
    if (!target) {
      throw new Error(i18n.t('common.messages.missingAddressForPreferredNameUnlink'));
    }
    await addStaticAccount(target);
    await ensureWalletReadyForMessageSigning(target);
    const { value, nonce } = await SuperheroApi.unclaimPreferredAensNameAddressLink(target);
    const payload = { address: target, value, nonce };
    const signature = await signAndVerifyAddressLink(target, signAddressLink, {
      action: 'unlink', principal: value, provider: 'prefaens', nonce,
    }, { type: 'address-link-prefaens-unclaim', ...payload });
    const res = await SuperheroApi.submitPreferredAensNameAddressLinkUnclaim({
      ...payload,
      signature,
    });
    return res.txHash;
  }, [addStaticAccount, ensureWalletReadyForMessageSigning, signAddressLink, targetAddress]);

  const unlinkBio = useCallback(async (address?: string) => {
    const target = address || targetAddress;
    if (!target) {
      throw new Error(i18n.t('common.messages.missingAddressForBioUnlink'));
    }
    await addStaticAccount(target);
    await ensureWalletReadyForMessageSigning(target);
    const unclaim = await SuperheroApi.unclaimBioAddressLink(target);
    const payload = await signAccountUnlink('bio', target, unclaim.nonce);
    const res = await SuperheroApi.submitBioAddressLinkUnclaim(payload);
    return res.txHash;
  }, [addStaticAccount, ensureWalletReadyForMessageSigning, signAccountUnlink, targetAddress]);

  const unlinkSite = useCallback(async (address?: string) => {
    const target = address || targetAddress;
    if (!target) {
      throw new Error(i18n.t('common.messages.missingAddressForSiteUnlink'));
    }
    await addStaticAccount(target);
    await ensureWalletReadyForMessageSigning(target);
    const unclaim = await SuperheroApi.unclaimSiteAddressLink(target);
    const payload = await signAccountUnlink('site', target, unclaim.nonce);
    const res = await SuperheroApi.submitSiteAddressLinkUnclaim(payload);
    return res.txHash;
  }, [addStaticAccount, ensureWalletReadyForMessageSigning, signAccountUnlink, targetAddress]);

  const unlinkXAccount = useCallback(async (address?: string) => {
    const target = address || targetAddress;
    if (!target) {
      throw new Error(i18n.t('common.messages.missingAddressForXUnlink'));
    }
    await addStaticAccount(target);
    await ensureWalletReadyForMessageSigning(target);
    const unclaim = await SuperheroApi.unclaimXAddressLink(target);
    const payload = await signAccountUnlink('x', target, unclaim.nonce);
    const res = await SuperheroApi.submitXAddressLinkUnclaim(payload);
    return res.txHash;
  }, [addStaticAccount, ensureWalletReadyForMessageSigning, signAccountUnlink, targetAddress]);

  /** Read the X-posting reward status without triggering a scan (no signature, no API cost). */
  const getXPostingRewardStatus = useCallback(async (address?: string) => {
    const target = address || targetAddress || activeAccount;
    if (!target) throw new Error('Missing address for reward status');
    return SuperheroApi.getXPostingRewardStatus(target);
  }, [targetAddress, activeAccount]);

  /**
   * Path-1 reward check: fetch a challenge, sign it to prove address ownership,
   * then submit to run the capped X scan. Returns the reward status (or a
   * rate-limited result when the 24h cap is hit).
   */
  const checkXPostingReward = useCallback(async (address?: string) => {
    const target = address || targetAddress || activeAccount;
    if (!target) throw new Error('Missing address for reward check');
    await addStaticAccount(target);
    await ensureWalletReadyForMessageSigning(target);
    const challenge = await SuperheroApi.createXPostingRewardRecheckChallenge(target);
    const signatureHex = await signAndVerifyLinkMessage(target, signMessage, challenge.message);
    return SuperheroApi.recheckXPostingReward({
      address: target,
      challenge_nonce: challenge.nonce,
      challenge_expires_at: String(challenge.expires_at),
      signature_hex: signatureHex,
    });
  }, [
    addStaticAccount,
    ensureWalletReadyForMessageSigning,
    signMessage,
    targetAddress,
    activeAccount,
  ]);

  return {
    canEdit,
    isConfigured: true,
    getProfile,
    getProfileOnChain,
    setProfile,
    completeXAddressLink,
    unlinkXAccount,
    linkBio,
    unlinkBio,
    linkSite,
    unlinkSite,
    linkPreferredAensName,
    unlinkPreferredAensName,
    getXPostingRewardStatus,
    checkXPostingReward,
  };
}
