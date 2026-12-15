import { Contract, type Encoded, Node } from '@aeternity/aepp-sdk';

import AddressLinkAci from '@/api/AddressLinkACI.json';
import SocialContractAci from '@/api/SocialContractACI.json';
import { SocialGraphConnectionsService } from '@/api/socialGraphConnections';

import type { ChainReader, IMutualFollow, MutualFollowsPage } from './friends';

const MUTUAL_PAGE_SIZE = 100;

type RecordValue = Record<string, unknown>;

/**
 * A page of `GET /api/social-graph/mutual`. A row without an address is
 * skipped: whatever the API lists is only a hint the chain checks anyway.
 */
export function mapMutualFollows(value: unknown): MutualFollowsPage {
  const dto = (value && typeof value === 'object' ? value : {}) as RecordValue;
  if (!Array.isArray(dto.items)) throw new Error('Invalid mutual follows page');
  const items = dto.items.flatMap((raw): IMutualFollow[] => {
    const row = (raw && typeof raw === 'object' ? raw : {}) as RecordValue;
    if (typeof row.address !== 'string') return [];
    return [{
      address: row.address,
      publicName: typeof row.public_name === 'string' ? row.public_name : null,
      nostrPubkey: typeof row.nostr_pubkey === 'string' ? row.nostr_pubkey : null,
    }];
  });
  const nextCursor = typeof dto.next_cursor === 'string' && dto.next_cursor
    ? dto.next_cursor
    : null;
  return { items, nextCursor };
}

export async function listMutualFollows(
  address: string,
  cursor?: string,
): Promise<MutualFollowsPage> {
  return mapMutualFollows(await SocialGraphConnectionsService.listSocialGraphMutual({
    address,
    cursor,
    limit: MUTUAL_PAGE_SIZE,
  }));
}

type ContractCall = (...args: unknown[]) => Promise<{ decodedResult: unknown }>;
type InitContract = (params: {
  aci: unknown;
  address: string;
}) => Promise<Record<string, ContractCall | unknown>>;

/**
 * Dry-run reads of the social graph and address-links contracts over
 * `initContract`. Each contract is set up on first use and kept, unless that
 * fails: the next read tries again.
 */
export function createChainReader(
  initContract: InitContract,
  contracts: { social: string; addressLink: string },
): ChainReader {
  const lazy = (aci: unknown, address: string) => {
    let contract: ReturnType<InitContract> | null = null;
    return () => {
      contract ??= initContract({ aci, address }).catch((error: unknown) => {
        contract = null;
        throw error;
      });
      return contract;
    };
  };
  const social = lazy(SocialContractAci, contracts.social);
  const links = lazy(AddressLinkAci, contracts.addressLink);
  const call = async (contract: ReturnType<InitContract>, method: string, ...args: unknown[]) => {
    const fn = (await contract)[method] as ContractCall;
    return (await fn(...args)).decodedResult;
  };
  return {
    async relationship(viewer, target) {
      const r = (await call(social(), 'get_relationship', viewer, target)) as RecordValue;
      return {
        viewerFollowsTarget: r.a_follows_b === true,
        targetFollowsViewer: r.b_follows_a === true,
        viewerBlockedTarget: r.a_blocked_b === true,
        targetBlockedViewer: r.b_blocked_a === true,
      };
    },
    async nostrLink(address) {
      const value = await call(links(), 'get_link', address, 'nostr');
      return typeof value === 'string' ? value : null;
    },
    async retired() {
      // (successor, freeze height, frozen, importing)
      const lifecycle = await call(social(), 'get_lifecycle');
      if (!Array.isArray(lifecycle) || lifecycle.length !== 4) throw new Error('Invalid lifecycle');
      const [successor, , frozen, importing] = lifecycle;
      return successor != null || frozen === true || importing === true;
    },
  };
}

/** Contracts on the network's node: dry runs need neither an account nor a wallet. */
export function nodeContracts(nodeUrl: string): InitContract {
  const onNode = new Node(nodeUrl);
  return async ({ aci, address }) => Contract.initialize({
    onNode,
    aci: aci as Parameters<typeof Contract.initialize>[0]['aci'],
    address: address as Encoded.ContractAddress,
  }) as unknown as Promise<Record<string, ContractCall | unknown>>;
}
