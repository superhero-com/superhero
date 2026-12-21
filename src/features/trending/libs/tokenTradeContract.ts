import {
  AeSdkAepp, type AccountBase, type AeSdkBase, type Encoded,
} from '@aeternity/aepp-sdk';
import { type BondingCurveTokenSale, initAffiliationTokenGatingTokenSale } from 'bctsl-sdk';
import type { TokenDto } from '@/api/generated/models/TokenDto';
import { formatTradeUnits } from './exactTokenTradeQuote';

const walletConnections = new WeakMap<BondingCurveTokenSale, NonNullable<AeSdkAepp['rpcClient']>>();

async function initializeSale(
  sdk: AeSdkBase,
  saleAddress: string,
  node: AeSdkBase['api'],
  account?: ReturnType<AeSdkBase['_resolveAccount']>,
) {
  const connection = sdk instanceof AeSdkAepp ? sdk.rpcClient : undefined;
  const sale = await initAffiliationTokenGatingTokenSale(
    sdk,
    saleAddress as Encoded.ContractAddress,
  );
  sale.contract.$options.onNode = node;
  sale.contract.$options.onAccount = account;
  if (connection && account) walletConnections.set(sale, connection);
  return sale;
}

function matchesSigner(sale: BondingCurveTokenSale, account: AccountBase) {
  const pinned = sale.contract.$options.onAccount;
  const { aeSdk: sdk } = sale;
  if (pinned?.address !== account.address || sale.contract.$options.onNode !== sdk.api) {
    return false;
  }
  // AeSdkAepp creates a new account wrapper on each lookup.
  if (sdk instanceof AeSdkAepp) {
    return Boolean(sdk.rpcClient && walletConnections.get(sale) === sdk.rpcClient);
  }
  return pinned === account;
}

export function isSigningSaleCurrent(sale: BondingCurveTokenSale) {
  try {
    // eslint-disable-next-line no-underscore-dangle
    return matchesSigner(sale, sale.aeSdk._resolveAccount());
  } catch {
    return false;
  }
}

export async function setupContractInstance(
  sdk: AeSdkBase,
  token: TokenDto,
  activeAccount?: string,
) {
  if (!token.sale_address) throw new Error('Token sale address not found');
  const node = sdk.api;
  let account: ReturnType<AeSdkBase['_resolveAccount']> | undefined;
  if (activeAccount) {
    try {
      // eslint-disable-next-line no-underscore-dangle
      const selected = sdk._resolveAccount();
      if (selected.address === activeAccount) account = selected;
    } catch {
      // The account may be restored before the SDK has registered it.
    }
  }
  return initializeSale(sdk, token.sale_address, node, account);
}

export async function setupSigningSale(
  sdk: AeSdkBase,
  saleAddress: string,
  cachedSale?: BondingCurveTokenSale,
) {
  // The SDK's default account proxy follows wallet account changes.
  // eslint-disable-next-line no-underscore-dangle
  const account = sdk._resolveAccount();
  const node = sdk.api;
  if (cachedSale?.address === saleAddress && cachedSale.aeSdk === sdk
    && matchesSigner(cachedSale, account)) return cachedSale;
  return initializeSale(sdk, saleAddress, node, account);
}

/** The supply the sale prices from, read by dry-run: the indexer's can lag behind it. */
export async function fetchTokenSupply(saleInstance: BondingCurveTokenSale): Promise<string> {
  const tokenContract = await saleInstance.tokenContractInstance();
  const { onNode, onAccount } = saleInstance.contract.$options;
  const { decodedResult } = await tokenContract.$call('total_supply', [], {
    callStatic: true, onNode, onAccount,
  });
  return BigInt(decodedResult).toString();
}

/**
 * Fetch user token balance
 */
export async function fetchUserTokenBalance(
  saleInstance: BondingCurveTokenSale,
  token: TokenDto,
  activeAccount: string,
): Promise<string> {
  if (!saleInstance) {
    throw new Error('Contract not initialized');
  }

  let balance = '0';

  try {
    const tokenContract = await saleInstance.tokenContractInstance();
    if (activeAccount) {
      const { onNode, onAccount } = saleInstance.contract.$options;
      const result: { decodedResult?: bigint } = await tokenContract.balance(
        activeAccount,
        { onNode, onAccount },
      );

      if (!result) throw new Error('User balance not fetched');
      const tokenBalance = result.decodedResult || 0n;

      if (!token) throw new Error('Token metadata not fetched');

      balance = formatTradeUnits(tokenBalance, Number(token.decimals ?? 18));
    }
  } catch (error) {
    console.error('Error fetching user token balance:', error);
    // Return '0' as fallback
  }

  return balance.toString();
}
