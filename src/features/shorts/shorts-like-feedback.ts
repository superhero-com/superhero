export type LikePhase = 'connecting' | 'signing' | 'cancelled' | 'error';

export function isWalletCancellation(error: unknown): boolean {
  const value = error as { name?: string; message?: string } | null;
  return value?.name === 'RpcRejectedByUserError'
    || /^(?:(?:wallet connection|transaction|request) )?cancell?ed\.?$|rejected by (?:the )?user|user (?:rejected|denied|cancelled|canceled)/i.test(value?.message || '');
}

export function likeFailurePhase(error: unknown): 'cancelled' | 'error' {
  return isWalletCancellation(error) ? 'cancelled' : 'error';
}
