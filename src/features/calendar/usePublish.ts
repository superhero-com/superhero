import { useCallback, useRef, useState } from 'react';
import { useAtom } from 'jotai';
import { useTranslation } from 'react-i18next';
import { CONFIG } from '@/config';
import { fetchArticlesConfig } from '@/features/articles/api';
import { uploadArticleImage } from '@/features/articles/cover-upload';
import { publishArticle } from '@/features/articles/publish-article';
import { useImageSession } from '@/features/profile-images/useImageSession';
import { request, SHORTS_API } from '@/features/shorts/api';
import { assertShortsNetwork, publishShort, signCreatorSession } from '@/features/shorts/shorts-creator-actions';
import { PublicationReviewPending } from '@/features/shorts/shorts-publication-session';
import { ShortsError } from '@/features/shorts/shorts-text';
import { creatorSessionAtom, openConnectedCreatorSession, type CreatorSession } from '@/features/shorts/shorts-wallet-session';
import type { Config as ShortsConfig } from '@/features/shorts/types';
import { serializeMentions } from '@/features/social/utils/mentions';
import { sendTippingPost } from '@/features/social/utils/sendPost';
import { uploadPostImages } from '@/features/social/utils/uploadPostImages';
import { useAeSdk } from '@/hooks/useAeSdk';
import { loadRouteCopy } from '@/i18n';
import { SendOnceError } from '@/libs/sendOnce';
import { AccountChangedError, pinSigner } from '@/utils/pinSigner';
import {
  articleImages, publishOnce, sendKey, toBlob, withReferences,
} from './publish';
import { CalendarStorageError, getImages } from './store';
import type { CalendarItem } from './types';

export type PublishStep = 'images' | 'wallet' | 'reel';
/** What the feeds need of a calendar post once the chain has it. */
export type SentCalendarPost = { content: string; media: string[]; topic?: string };

/** Publishes calendar items through the same steps as the composer, the editor and the Studio. */
export function usePublish() {
  const { t } = useTranslation('calendar');
  const { sdk, isActiveAccount, signMessage } = useAeSdk();
  const { authenticate } = useImageSession('post');
  const [creator, setCreator] = useAtom(creatorSessionAtom);
  const [running, setRunning] = useState<{ id: string; step: PublishStep }>();
  const [failure, setFailure] = useState<{ id: string; message: string }>();
  const busy = useRef(false);

  const sendPost = async (item: CalendarItem, step: (value: PublishStep) => void) => {
    if (item.content.kind !== 'post') return undefined;
    const { owner, content: post } = item;
    const check = () => { if (!isActiveAccount(owner)) throw new AccountChangedError(); };
    const images = await getImages(item.id);
    let media: string[] = [];
    if (images.length) {
      step('images');
      media = await uploadPostImages(images.map((image) => async () => toBlob(image)), {
        session: await authenticate(),
        check,
        signal: new AbortController().signal,
        onProgress: () => {},
      });
    }
    step('wallet');
    const content = serializeMentions(post.text, post.mentions).trim();
    const signer = pinSigner(sdk, owner, isActiveAccount, { kind: 'post', content, media });
    await sendTippingPost<SentCalendarPost>(signer, {
      key: sendKey(item.id),
      author: owner,
      content,
      media,
      details: { content, media, topic: post.topic },
    });
    return undefined;
  };

  const sendArticle = async (item: CalendarItem, step: (value: PublishStep) => void) => {
    if (item.content.kind !== 'article') return undefined;
    const { owner, content: article } = item;
    const { language } = article;
    const text = { title: article.title, body: article.body, cover: article.cover };
    const config = await fetchArticlesConfig();
    if (!config.enabled || config.network !== CONFIG.NETWORK) throw new Error(t('unavailable'));
    const references = new Map<string, string>();
    // Editing can have removed some of them from the text.
    const used = articleImages(text);
    const images = (await getImages(item.id)).filter(({ reference }) => used.includes(reference!));
    if (images.length) step('images');
    // One after the other: the server admits few uploads at a time.
    // eslint-disable-next-line no-restricted-syntax
    for (const image of images) {
      // eslint-disable-next-line no-await-in-loop
      references.set(image.reference!, await uploadArticleImage(toBlob(image), {
        authenticate,
        isCurrent: isActiveAccount,
        onProgress: () => {},
        signal: new AbortController().signal,
      }));
    }
    step('wallet');
    await publishArticle({
      sdk,
      author: owner,
      isActiveAccount,
      authenticate,
      text: withReferences(text, references),
      language,
      key: sendKey(item.id),
    });
    return undefined;
  };

  const sendReel = async (item: CalendarItem, step: (value: PublishStep) => void) => {
    if (item.content.kind !== 'reel') return undefined;
    const { owner, content: { shortId } } = item;
    step('reel');
    await loadRouteCopy('shorts');
    const config = await request<ShortsConfig>('/config', undefined, undefined, { timeout: 20_000 });
    const check = () => {
      if (!isActiveAccount(owner)) throw new ShortsError('errors.walletChangedShort');
    };
    check();
    const connected = config.creatorAccess === 'connected-wallet';
    let session: CreatorSession | undefined = creator && creator.address === owner
      && creator.expiresAt > Date.now() && creator.api === SHORTS_API
      && creator.network === config.network && creator.contract === config.contract
      && (connected || creator.kind !== 'connected-wallet') ? creator : undefined;
    if (!session && connected) {
      await openConnectedCreatorSession(owner, config.network, config.contract, (next) => {
        if (!isActiveAccount(owner)) return false;
        session = next;
        return true;
      });
    } else if (!session) {
      await assertShortsNetwork(config, sdk);
      session = await signCreatorSession(owner, config.contract, signMessage, check);
    }
    const login = session!;
    setCreator(login);
    const path = `/shorts?short=${encodeURIComponent(shortId)}`;
    try {
      await publishShort(shortId, {
        auth: () => {
          check();
          if (login.expiresAt <= Date.now()) throw new ShortsError('errors.studioConnecting');
          return login.token;
        },
        signal: new AbortController().signal,
        onWaiting: () => {},
      });
      return { status: 'published' as const, path, publishedAt: Date.now() };
    } catch (cause) {
      if (cause instanceof PublicationReviewPending) return { status: 'review' as const, path };
      throw cause;
    }
  };

  const explain = (cause: unknown) => {
    if (cause instanceof CalendarStorageError) return t(`storage_${cause.code}`);
    if (cause instanceof SendOnceError) return t(cause.code === 'notSaved' ? 'storage_full' : 'refused');
    return t('publishFailed', { message: cause instanceof Error ? cause.message : '' });
  };

  const publish = async (item: CalendarItem) => {
    if (busy.current) return;
    busy.current = true;
    const step = (value: PublishStep) => setRunning({ id: item.id, step: value });
    setFailure(undefined);
    step(item.content.kind === 'reel' ? 'reel' : 'wallet');
    try {
      if (!isActiveAccount(item.owner)) throw new AccountChangedError();
      await publishOnce(item.id, (claimed) => ({
        post: sendPost, article: sendArticle, reel: sendReel,
      }[claimed.content.kind](claimed, step)));
    } catch (cause) {
      setFailure({ id: item.id, message: explain(cause) });
    } finally {
      busy.current = false;
      setRunning(undefined);
    }
  };
  const clearFailure = useCallback(() => setFailure(undefined), []);
  return {
    publish, running, failure, clearFailure,
  };
}
