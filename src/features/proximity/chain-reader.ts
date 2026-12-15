import { CONFIG } from '@/config';

import type { ChainReader } from './friends';
import { createChainReader, nodeContracts } from './social-graph';

let pinned: { key: string; reader: ChainReader } | undefined;

/** The pinned contracts on this network's node, set up once for the page rather than per lookup. */
export function nearbyChainReader(): ChainReader {
  const contracts = {
    social: CONFIG.SOCIAL_GRAPH_CONTRACT_ADDRESS ?? '',
    addressLink: CONFIG.ADDRESS_LINK_CONTRACT_ADDRESS,
  };
  const key = [CONFIG.NODE_URL, contracts.social, contracts.addressLink].join(' ');
  if (pinned?.key !== key) {
    pinned = { key, reader: createChainReader(nodeContracts(CONFIG.NODE_URL), contracts) };
  }
  return pinned.reader;
}
