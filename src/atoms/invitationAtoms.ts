import { atom } from 'jotai';
import type { Encoded } from '@aeternity/aepp-sdk';

export interface InvitationInfo {
  inviter: Encoded.AccountAddress;
  invitee: Encoded.AccountAddress;
  secretKey?: string;
  date: number;
  amount: number;
}

export interface InvitationStatus {
  hash: string;
  status: 'created' | 'claimed' | 'revoked';
  invitee: string;
  date?: string;
  amount: string;
  revoked: boolean;
  revokedAt?: string;
  revokeTxHash?: string;
  claimed: boolean;
  claimedBy?: string; // Address of the user who claimed the invite
  claimedAt?: string; // When the invite was claimed
  claimTxHash?: string; // Transaction hash of the claim
  secretKey?: string;
}

// Current-session generated invitations. Do not persist invitation secrets locally.
export const invitationListAtom = atom<InvitationInfo[]>([]);

// Current invitation code from URL.
export const invitationCodeAtom = atom<string | undefined>(undefined);

export interface ClaimedInfo {
  claimedBy: string;
  claimedAt?: number;
  claimTxHash?: string;
}

// Recently revoked invitations (for optimistic UI updates)
export const recentlyRevokedInvitationsAtom = atom<string[]>([]);
