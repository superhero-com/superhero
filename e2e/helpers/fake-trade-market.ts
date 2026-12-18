import { readFileSync } from 'node:fs';
import type { BrowserContext, Page } from '@playwright/test';
import { encode, Encoding } from '@aeternity/aepp-sdk';
import {
  AciContractCallEncoder, ContractByteArrayEncoder, TypeResolver,
} from '@aeternity/aepp-calldata';
import { buyPrice, sellReturn } from '../../src/__tests__/helpers/bondingCurveContract';
import { createFakeTradeNode, type FakeTradeCall } from '../../src/__tests__/helpers/fakeTradeNode';

/** A bonding-curve market for the trade fixtures, served on their dev-server origin. */
export const origin = 'http://127.0.0.1:5173';
export const token = encode(new Uint8Array(32).fill(2), Encoding.ContractAddress);
export const sale = encode(new Uint8Array(32).fill(1), Encoding.ContractAddress);
const swap = encode(new Uint8Array(32).fill(5), Encoding.TxHash);
export const units = 10n ** 18n;
const saleAci = JSON.parse(readFileSync(new URL('../../node_modules/bctsl-contracts/generated/AffiliationBondingCurveTokenSale.aci.json', import.meta.url), 'utf8'));
const tokenAci = JSON.parse(readFileSync(new URL('../../node_modules/aeternity-fungible-token/generated/FungibleTokenFull.aci.json', import.meta.url), 'utf8'));
const encoders = [new AciContractCallEncoder(saleAci), new AciContractCallEncoder(tokenAci)];
const encoder = new ContractByteArrayEncoder();
const typeResolver = new TypeResolver();
const returnValue = (value: unknown, kind: string | object) => (
  encoder.encodeWithType(value, typeResolver.resolveType(kind))
);

export function decodeTradeCall(call: FakeTradeCall) {
  const calldata = encoders[Number(call.contractId === token)];
  const { functionName, contractName } = calldata.decodeFunction(call.callData);
  const { args } = calldata.decodeCall(contractName, functionName, call.callData);
  return { functionName, args };
}

export async function mockMarket(context: BrowserContext, initialAllowance?: bigint) {
  let supply = 100_000n * units;
  let balance = 100n * units;
  let allowance = initialAllowance;
  let swapMined = false;
  const receiptBlocked = new Set<Page>();
  // Node requests that never get an answer: broadcasts still reach the chain.
  const unanswered = { broadcasts: false, hashes: new Set<string>() };
  const chain = createFakeTradeNode({
    callResult(call, mined) {
      const { functionName, args } = decodeTradeCall(call);
      switch (functionName) {
        case 'token_contract':
          return returnValue(token, 'contract_pubkey');
        case 'meta_info':
          return returnValue(['Example', 'EXAMPLE', 18n], { tuple: ['string', 'string', 'int'] });
        case 'balance':
          return returnValue(balance, { option: ['int'] });
        case 'total_supply':
          return returnValue(supply, 'int');
        case 'allowance':
          return returnValue(allowance, { option: ['int'] });
        case 'price':
          return returnValue(buyPrice(supply, args[0]), 'int');
        case 'sell_return':
          return returnValue(sellReturn(supply, args[0]), 'int');
        case 'create_allowance':
        case 'change_allowance':
          if (mined) allowance = (allowance ?? 0n) + args[1];
          return returnValue([], 'unit');
        case 'buy':
          if (mined) {
            supply += args[0];
            balance += args[0];
          }
          return returnValue([], 'unit');
        case 'sell': {
          const value = sellReturn(supply, args[0]);
          if (mined) {
            supply -= args[0];
            balance -= args[0];
            allowance = allowance! - args[0];
          }
          return returnValue(value, 'int');
        }
        default:
          throw new Error(`Unexpected contract call: ${functionName}`);
      }
    },
  });
  await context.route('**/*', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.pathname.endsWith(`/v3/transactions/${swap}`)) {
      await route.fulfill({
        headers: { 'access-control-allow-origin': origin },
        json: { block_height: swapMined ? 10 : -1 },
      });
      return;
    }
    if (url.origin !== origin) {
      await route.abort();
      return;
    }
    if (!url.pathname.startsWith('/fake-trade-node/')) {
      if (['GET', 'HEAD'].includes(request.method())) await route.continue();
      else await route.abort();
      return;
    }
    url.pathname = url.pathname.replace('/fake-trade-node', '');
    if (request.method() === 'POST' && url.pathname === '/v3/transactions' && unanswered.broadcasts) {
      chain.request(request.method(), url, request.postDataJSON());
      return;
    }
    if ([...unanswered.hashes].some((hash) => url.pathname.includes(hash))) return;
    if (receiptBlocked.has(request.frame().page()) && url.pathname.endsWith('/info')) {
      await route.fulfill({ status: 500, json: { reason: 'Receipt temporarily unavailable in this tab' } });
      return;
    }
    const response = chain.request(request.method(), url, request.postDataJSON());
    await route.fulfill({ status: response.status ?? 200, json: response.body });
  });
  return {
    chain,
    receiptBlocked,
    unanswered,
    settleSwap: () => { swapMined = true; },
  };
}
