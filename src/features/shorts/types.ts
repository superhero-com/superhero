import type { ShortsRelease } from './shorts-release';
import type { ShortsContractPolicy } from './shorts-contract-policy';
import type { UploadCapability } from './shorts-upload-policy';

export interface Short {
  nsfw?: boolean;
  contentWarning?: 'feed-excluded' | 'unreviewed';
  publicationStatus?: 'draft' | 'published' | 'withdrawn';
  publicationPending?: boolean;
  publicationExecution?: 'ok' | 'revert' | 'error';
  publicationRequest?: 'reviewing' | 'preparing' | 'queued' | 'claimed' | 'signed' | 'confirmed' | 'reconciled' | 'cancelled' | 'reverted';
  guidelines?: { status: 'analyzing' | 'reviewing' | 'eligible' | 'ineligible' | 'unavailable'; reason?: string; approval?: 'demo' };
  id: string;
  title: string;
  topic: string;
  creator: string;
  status: string;
  cid: string;
  bytes: number;
  duration: number;
  likes: number;
  views: number;
  periodViews?: number;
  engagement?: { score: number };
  liked: boolean;
  mine: boolean;
  moderation: string;
  createdAt?: number;
  description?: string;
  language?: string;
  synthetic?: boolean;
  sponsored?: boolean;
  captions?: boolean;
  classification?: Classification;
  reviewReason?: string;
  appeal?: { message: string; at: number; status: string };
}
export interface Account {
  address: string;
  wallet: string;
  available: string;
  earned: string;
  claimed: string;
  previousAvailable?: string;
  rewardAccounts?: { contract: string; available: string }[];
}
export interface Config {
  tipping?: boolean;
  uploads?: UploadCapability;
  likeMode?: 'free' | 'paid';
  likeSponsorship?: {
    authorization?: 'signed-like';
    enabled: boolean; gasLimit: number; gasPrice: string; maxFee: string; ttlBlocks: number;
  };
  policy?: ShortsContractPolicy;
  rewardContracts?: { contract: string; aci: unknown[] }[];
  release?: ShortsRelease;
  catalogPaging?: boolean;
  followingPaging?: boolean;
  studioPaging?: boolean;
  realtime?: boolean;
  previousContract?: string;
  previousAci?: unknown[];
  creatorAccess?: 'connected-wallet' | 'signed-session';
  visualModeration: boolean;
  mode: string;
  network: string;
  contract: string;
  likeFee: string;
  ipfs: boolean;
  topics: string[];
  operator: string;
  aci: unknown[];
  bytecodeHash: string;
  classification: string;
  analyticsSince: number;
}
export interface Dashboard {
  account: Account;
  shorts: Short[];
  library?: StudioCounts;
  index?: StudioIndex;
  period?: StudioPeriod;
  totalViews?: number;
  totalLikes?: number;
  receipts?: { tx: string; action: string; at: number }[];

}
export interface StudioCounts {
  all: number; published: number; draft: number; withdrawn: number;
  restricted: number; firstRestricted?: string | null;
}
export interface StudioIndex {
  height: number; syncedAt: number; stale: boolean; confirmationsRequired: number;
  confirmedHeight: number;
}
export interface StudioPeriod { days: number; start: number; end: number }
export interface StudioContentPage {
  items: Short[]; total: number; counts: StudioCounts; next?: string | null;
  previous?: string | null;
  index: StudioIndex; period: StudioPeriod;
}
export interface StudioVideo { video: Short; index: StudioIndex; period: StudioPeriod }
export interface Review {
  nsfw?: boolean;
  safety?: VisualSafety;
  reviewedTopic?: string;
  description?: string; language?: string; synthetic?: boolean; sponsored?: boolean;
  reviewHistory?: {
    at: number; operator: string; reason: string; approved: boolean; topic: string;
  }[];
  reviewReason?: string;
  classification?: Classification;
  appeal?: { message: string; status: string };
  reportDetails?: { id: string; reason: string; detail: string; at: number }[];
  id: string;
  previewUrl: string;
  reports: number;
  title: string;
  topic: string;
  moderation: string;
}

export interface PlaybackSummary {
  views: number; reach: number; watchSeconds: number; watchHours: number;
  averageSeconds: number | null;
  completion: number | null; retention: { at: number; viewers: number }[];
}
export interface LedgerEntry {
  id: string; tx: string; at: number; height: number; confirmations: number; confirmed: boolean;
  action: string; actor: string; beneficiary: string; amount: string; amountAe: string;
  shortId?: string; source?: string;
}
export interface Performance {
  days: number; start: number; end: number; timezone: string; since: number; retentionDays: number;
  partial: boolean; previousPartial: boolean; generatedAt: number;
  summary: PlaybackSummary; previous: PlaybackSummary;
  series: ({ at: number } & PlaybackSummary)[];
  videos: Record<string, PlaybackSummary>;
  topShorts?: Short[];
  videoBreakdown?: { total: number; returned: number; complete: boolean };
  sources: { source: string; views: number | null; suppressed: boolean }[];
  finance: {
    truncated?: boolean;
    series?: { at: number; earnedAe: string; paidLikes: number }[];
    syncedAt: number; stale: boolean; message: string; confirmationsRequired: number;
    earned: string; paidLikes: number; pending: number; entries: LedgerEntry[];
  };
  previousFinance: { earned: string; paidLikes: number };
}
export interface Classification {
  status: string; model: string | null; topic: string; reason: string; evidenceHash: string;
  taxonomy: string; rubric: string;
}
export interface VisualSafety {
  status: 'no_flags' | 'review' | 'blocked' | 'error';
  reason: string; checkedAt: number; frameCount?: number; sampling?: string;
  maxNsfwScore?: number; policy?: string; evidenceHash?: string;
  labels?: { topic: string; score: number }[];
  frames?: {
    at: number; sha256: string; nsfwScore: number; labels: { topic: string; score: number }[];
  }[];
}

// In-memory only; a first wallet connection preserves the guest draft.
export interface UploadDraft {
  step: number;
  revision?: number;
  file?: File;
  title: string;
  description: string;
  topic: string;
  language: string;
  captions: string;
  synthetic: boolean;
  sponsored: boolean;
  rights: boolean;
}
