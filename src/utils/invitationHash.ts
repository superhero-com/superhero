export const INVITE_CODE_QUERY_KEY = 'invite_code';

export function invitationFromHash(hash: string) {
  return hash ? new URLSearchParams(hash.slice(1)).get(INVITE_CODE_QUERY_KEY) : null;
}
