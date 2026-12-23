import { atom } from 'jotai';

export const profileEditModalOpenAtom = atom(false);

type ProfileEditModalFlow = {
  /** Who signed in: the flow is not for an account switched to since. */
  account?: string;
  redirectToProfileOnClose: boolean;
  showSkip: boolean;
};
export const NO_PROFILE_EDIT_FLOW: ProfileEditModalFlow = {
  redirectToProfileOnClose: false,
  showSkip: false,
};
export const profileEditModalFlowAtom = atom(NO_PROFILE_EDIT_FLOW);
export const profileEditModalPendingAfterConnectAtom = atom(false);
