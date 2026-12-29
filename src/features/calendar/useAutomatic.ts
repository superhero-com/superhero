import { useState } from 'react';
import { useAtom } from 'jotai';
import { useQuery } from '@tanstack/react-query';
import { getBalance, type AccountBase, type Encoded } from '@aeternity/aepp-sdk';
import { CONFIG } from '@/config';
import { imageRequest, type ImageConfig } from '@/features/profile-images/api';
import { useImageSession } from '@/features/profile-images/useImageSession';
import { uploadPostImages } from '@/features/social/utils/uploadPostImages';
import type { InlineSdkAccount } from '@/features/wallet/inline-sdk-account';
import { useAeSdk } from '@/hooks/useAeSdk';
import { AccountChangedError, pinSigner } from '@/utils/pinSigner';
import { normalizeLinkSignature } from '@/utils/signLinkMessage';
import {
  addPostsFromServer, approveOnce, buildPayment, cancelAutomatic, moveAutomatic, postTitle,
  rewriteAutomatic,
} from './automatic';
import { toBlob } from './publish';
import {
  approvePost, fetchSchedulingConfig, listPosts, requestQuote, requestScheduleChallenge,
  ScheduleError, scheduleSessionAtom, verifyScheduleChallenge, type Quote, type SchedulingConfig,
} from './schedule-api';
import { changeItem, getImages, goesOutAlone } from './store';
import type { CalendarItem, NewCalendarItem, StoredImage } from './types';

/** An outside wallet asks twice, `sign` and `pay`. The built-in one asks once, `both`. */
export type ApprovalStep = 'images' | 'fee' | 'sign' | 'pay' | 'both' | 'resign' | 'signIn' | 'saving';

/** What the user is asked to approve. */
export type Offer = { quote: Quote; fee: string; twoSteps: boolean };

/** Null when posts can't go out by themselves here. Every post then keeps the one tap flow. */
export function useSchedulingConfig(): SchedulingConfig | null {
  const { data } = useQuery({
    queryKey: ['scheduling-config'],
    queryFn: async () => await fetchSchedulingConfig() ?? null,
    staleTime: 60_000,
    retry: 1,
  });
  return data ?? null;
}

/** Whether a post can still be signed and paid for ahead. The minute is for doing so. */
export const canGoOutAlone = (
  item: Pick<CalendarItem, 'at' | 'content' | 'channels' | 'status' | 'auto'>,
  config: SchedulingConfig | null,
  now: number,
) => !!config && item.content.kind === 'post' && item.channels.superhero && item.status === 'scheduled'
  && !goesOutAlone(item) && item.at - now >= config.minLeadMs + 60_000
  && item.at - now <= config.maxAheadMs;

/** Signs, pays for, changes and cancels the posts of one wallet that go out by themselves. */
export function useAutomatic(owner: string) {
  const {
    sdk, isActiveAccount, signPost, signMessage,
  } = useAeSdk();
  const { authenticate } = useImageSession('post');
  const [session, setSession] = useAtom(scheduleSessionAtom);
  const [step, setStep] = useState<ApprovalStep>();

  const check = () => { if (!isActiveAccount(owner)) throw new AccountChangedError(); };
  const working = async <T>(run: () => Promise<T>) => {
    try { return await run(); } finally { setStep(undefined); }
  };
  const getAccount = () => {
    // eslint-disable-next-line no-underscore-dangle
    const account = pinSigner(sdk, owner, isActiveAccount)._resolveAccount();
    return {
      account: account as AccountBase,
      builtIn: 'signScheduledPost' in account
        ? account as unknown as InlineSdkAccount : undefined,
    };
  };

  const upload = async (images: StoredImage[]) => {
    if (!images.length) return [];
    setStep('images');
    return uploadPostImages(images.map((image) => async () => toBlob(image)), {
      session: await authenticate(),
      check,
      signal: new AbortController().signal,
      onProgress: () => {},
    });
  };

  const signIn = async () => {
    if (session?.address === owner && session.expiresAt > Date.now() + 30_000) return session.token;
    setStep('signIn');
    const [{ contract }, challenge] = await Promise.all([
      imageRequest<ImageConfig>('/config'), requestScheduleChallenge(owner),
    ]);
    const expected = `Superhero scheduled posts\nOrigin: ${window.location.origin}\nNetwork: ${CONFIG.NETWORK}\nContract: ${contract}\nAddress: ${owner}\nNonce: ${challenge.id}\nExpires: ${new Date(challenge.expiresAt).toISOString()}\nView, change and cancel your scheduled posts for 30 minutes. No tokens are transferred.`;
    if (challenge.message !== expected || !/^[a-f0-9]{48}$/.test(challenge.id)) throw new ScheduleError('mismatch');
    check();
    const next = await verifyScheduleChallenge(
      challenge.id,
      await signMessage(challenge.message, owner),
    );
    check();
    if (next.address !== owner) throw new AccountChangedError();
    setSession(next);
    return next.token;
  };
  const sessionFor = async (item: CalendarItem) => (item.auto?.token ? undefined : signIn());

  /** Uploads the images and asks what publishing costs. Pass `uploaded` to ask again. */
  const prepare = (item: CalendarItem, config: SchedulingConfig, uploaded?: string[]) => (
    working(async (): Promise<Offer> => {
      if (item.content.kind !== 'post') throw new ScheduleError('kind');
      check();
      const media = uploaded ?? await upload(await getImages(item.id));
      setStep('fee');
      const quote = await requestQuote({
        author: owner, title: postTitle(item.content), media, publishAt: item.at,
      }, config);
      const { fee } = await buildPayment(quote, sdk.api);
      const balance = await getBalance(owner as Encoded.AccountAddress, { onNode: sdk.api });
      if (BigInt(balance) < BigInt(quote.amount) + BigInt(fee)) throw new ScheduleError('balance');
      return { quote, fee, twoSteps: !getAccount().builtIn };
    })
  );

  /** The post first and the payment last, so saying no to the post never costs anything. */
  const approve = (item: CalendarItem, { quote }: Offer) => working(async () => {
    const node = sdk.api;
    const post = { content: quote.title, media: quote.media };
    const done = await approveOnce(item.id, {
      quote,
      node,
      sign: async () => {
        if (quote.expiresAt <= Date.now()) throw new ScheduleError('expired', 409);
        const { account, builtIn } = getAccount();
        if (builtIn) {
          const { tx } = await buildPayment(quote, node);
          check();
          setStep('both');
          const { publishAt } = quote;
          const signed = await builtIn.signScheduledPost({ ...post, publishAt }, tx);
          setStep('saving');
          return { signature: normalizeLinkSignature(signed.signature), payment: signed.payment! };
        }
        setStep('sign');
        const signature = await signPost(post, owner);
        // The server checks the signature before anyone pays.
        await approvePost(quote.id, { token: quote.token }, { signature });
        const { tx } = await buildPayment(quote, node);
        setStep('pay');
        const payment = await account.signTransaction(tx, { networkId: CONFIG.NETWORK });
        setStep('saving');
        return { signature, payment };
      },
    });
    if (!done) throw new ScheduleError('busyTab');
  });

  /** Changes a post that goes out by itself. New text or images only need a new signature. */
  const change = (
    item: CalendarItem,
    { at, content, channels }: NewCalendarItem,
    images?: StoredImage[],
  ) => working(async () => {
    if (content.kind !== 'post' || item.content.kind !== 'post' || !item.auto) throw new ScheduleError('kind');
    check();
    const login = await sessionFor(item);
    const title = postTitle(content);
    if (images || title !== postTitle(item.content)) {
      const media = images ? await upload(images) : item.auto.media;
      const { builtIn } = getAccount();
      check();
      setStep('resign');
      const signature = builtIn
        ? normalizeLinkSignature(
          (await builtIn.signScheduledPost({ content: title, media, publishAt: at })).signature,
        )
        : await signPost({ content: title, media }, owner);
      setStep('saving');
      await rewriteAutomatic(item.id, {
        content, media, signature, images,
      }, login);
    }
    setStep('saving');
    if (at !== item.at) await moveAutomatic(item.id, at, login);
    await changeItem(item.id, (current) => ({
      ...current, channels: { ...current.channels, x: channels.x },
    }));
  });

  const cancel = (item: CalendarItem) => working(async () => {
    const login = await sessionFor(item);
    setStep('saving');
    await cancelAutomatic(item.id, login);
  });

  /** Shows what this wallet scheduled on other devices. */
  const sync = () => working(async () => {
    await addPostsFromServer(owner, await listPosts({ session: await signIn() }));
  });

  return {
    step, prepare, approve, change, cancel, sync,
  };
}
