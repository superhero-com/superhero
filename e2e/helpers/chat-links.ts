import { type Encoded, verifyMessageSignature } from '@aeternity/aepp-sdk';
import type { Page } from '@playwright/test';
import * as nip19 from 'nostr-tools/nip19';
import { type Event, verifyEvent } from 'nostr-tools/pure';

/** Links the contract would hold: one chat key per wallet and one wallet per chat key. */
export class ChatLinks {
  links = new Map<string, string>();

  /** Wallets whose link check fails. */
  unreachable = new Set<string>();

  submissions = 0;

  /** Answers the account and address-link API. A link needs both real signatures, as on chain. */
  async mock(page: Page) {
    await page.route(/\/api\/accounts\/ak_/, (route) => {
      const address = new URL(route.request().url()).pathname.split('/').pop()!;
      if (this.unreachable.has(address)) return route.fulfill({ status: 503, json: {} });
      const npub = this.links.get(address);
      return route.fulfill({ json: { address, links: npub ? { nostr: npub } : {} } });
    });
    await page.route(/\/api\/accounts\/by-nostr/, (route) => {
      const pubkeys = new URL(route.request().url()).searchParams.get('pubkeys')!.split(',');
      const owners = [...this.links].map(([address, npub]) => ({
        address, chain_name: null, nostr_pubkey: String(nip19.decode(npub).data),
      }));
      return route.fulfill({ json: owners.filter((o) => pubkeys.includes(o.nostr_pubkey)) });
    });
    await page.route('**/api/address-links/nostr/claim', (route) => route.fulfill({ json: { nonce: 1 } }));
    await page.route('**/api/address-links/nostr/submit', (route) => {
      const {
        address, value, nonce, signature, nostr_event: sent,
      } = route.request().postDataJSON() as {
        address: Encoded.AccountAddress; value: string; nonce: number; signature: string;
        nostr_event: string;
      };
      const proof = JSON.parse(sent) as Event;
      const message = `link:${address}:nostr:${value}:${nonce}`;
      const accepted = verifyMessageSignature(message, Buffer.from(signature, 'hex'), address)
        && verifyEvent(proof) && proof.content === message
        && proof.pubkey === nip19.decode(value).data
        && !this.links.has(address) && ![...this.links.values()].includes(value);
      if (!accepted) return route.fulfill({ status: 400, json: { message: 'REFUSED' } });
      this.submissions += 1;
      this.links.set(address, value);
      return route.fulfill({ json: { txHash: `th_test_${this.submissions}` } });
    });
  }
}
