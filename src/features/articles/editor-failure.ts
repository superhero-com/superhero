import { CONFIG } from '@/config';
import { ImageRequestError } from '@/features/profile-images/api';
import { MediaAccessError } from '@/features/profile-images/media-access';
import { AccountChangedError } from '@/utils/pinSigner';
import { ArticleRequestError } from './errors';

export type PublishStage = 'checking' | 'verifying' | 'uploading' | 'signing';
type Stage = PublishStage | 'cover' | 'image' | 'version';

const fallback = {
  checking: 'articles.editor.publishUnavailable',
  version: 'articles.editor.checkError',
  verifying: 'articles.editor.verificationError',
  uploading: 'articles.editor.documentError',
  signing: 'articles.editor.postError',
  image: 'articles.editor.imageFailed',
  cover: 'articles.editor.coverUploadError',
};

export const networkLabel = CONFIG.NETWORK === 'ae_mainnet' ? 'æternity Mainnet' : 'æternity Testnet';

// Only present known, actionable causes. Raw errors can include internal host
// names, wallet addresses or request payloads. A signing failure is distinct
// from a failed upload: the document could already be on IPFS.
export function editorFailure(cause: unknown, stage: Stage, invalidate?: () => void): string {
  if (cause instanceof AccountChangedError) return 'common:accountChanged';
  if (cause instanceof MediaAccessError) {
    if (cause.reason === 'site') return 'articles.editor.wrongSite';
    if (cause.reason === 'serviceNetwork') return 'articles.editor.serviceNetwork';
    if (cause.reason === 'network') return 'articles.editor.networkError';
    if (cause.reason === 'changed') return 'common:accountChanged';
    if (cause.reason === 'invalid') return 'articles.editor.verificationError';
    return 'articles.editor.publishUnavailable';
  }

  if (cause instanceof ImageRequestError || cause instanceof ArticleRequestError) {
    if (cause.status === 401 || cause.status === 403) {
      invalidate?.();
      return 'articles.editor.sessionExpired';
    }
    if (cause.status === 429) return 'articles.editor.limited';
    if (stage === 'uploading') {
      if (cause.status === 409) return 'articles.editor.notIndexed';
      if (cause.status === 400 || cause.status === 422) return 'articles.editor.invalidDocument';
      if (cause.status === 413) return 'articles.editor.bodyTooLong';
    }
    return fallback[stage];
  }

  const error = cause as { code?: number; validation?: { key: string }[] } | null;
  const message = cause instanceof Error ? cause.message : '';
  if (error?.code === 4001 || /^(?:inline wallet: )?(?:cancelled|canceled|declined)$|(?:user (?:rejected|denied|cancelled)|rejected by user|transaction cancel(?:led|ed))/i.test(message)) {
    return 'articles.editor.cancelled';
  }
  if (stage === 'signing' && Array.isArray(error?.validation)
    && error.validation.some((entry) => entry?.key === 'InsufficientBalance')) {
    return 'common:socialGraph.errors.insufficientFundsUnknown';
  }
  return fallback[stage];
}
