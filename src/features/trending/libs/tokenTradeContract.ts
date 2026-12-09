import {
  AeSdkBase, Contract, ContractMethodsBase, Encoded,
} from '@aeternity/aepp-sdk';
import { BondingCurveTokenSale, initAffiliationTokenGatingTokenSale, toTokenDecimals } from 'bctsl-sdk';
import { TokenDto } from '@/api/generated/models/TokenDto';
import { fetchJson } from '../../../utils/common';

// Contract instances cache
let tokenSaleInstance: BondingCurveTokenSale | undefined;
let bondingCurveInstance: Contract<ContractMethodsBase> | undefined;

/**
 * Setup contract instance for token trading
 */
export async function setupContractInstance(
  sdk: AeSdkBase,
  token: TokenDto,
  { forTrade = false }: { forTrade?: boolean } = {},
): Promise<{
  tokenSaleInstance: BondingCurveTokenSale;
  bondingCurveInstance: Contract<ContractMethodsBase>;
}> {
  if (!token.sale_address) {
    throw new Error('Token sale address not found');
  }

  // Resolve SDK proxies now: subsequent account/network selections must not
  // change a pending order's caller or chain.
  // Browsing/quoting remains available without a selected account.
  // _resolveAccount is the SDK's public resolver; getContext alone returns a proxy.
  // eslint-disable-next-line no-underscore-dangle
  const context = forTrade ? sdk.getContext({ onAccount: sdk._resolveAccount(), onNode: sdk.api }) : undefined;

  // Initialize token sale contract
  const saleInstance = await initAffiliationTokenGatingTokenSale(
    sdk,
    token.sale_address as Encoded.ContractAddress,
  );
  if (context) {
    saleInstance.contract.$options.onAccount = context.onAccount;
    saleInstance.contract.$options.onNode = context.onNode;
  }

  // Get bonding curve contract instance
  const curveInstance = (await saleInstance.bondingCurveContract()).instance;
  tokenSaleInstance = saleInstance;
  bondingCurveInstance = curveInstance;

  return {
    tokenSaleInstance: saleInstance,
    bondingCurveInstance: curveInstance,
  };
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
      const result: { decodedResult?: bigint } = await tokenContract.balance(activeAccount);

      if (!result) throw new Error('User balance not fetched');
      const tokenBalance = result.decodedResult || 0n;

      if (!token) throw new Error('Token metadata not fetched');

      balance = toTokenDecimals(tokenBalance, (token.decimals || 18n) as any, 0n);
    }
  } catch (error) {
    console.error('Error fetching user token balance:', error);
    // Return '0' as fallback
  }

  return balance.toString();
}

/**
 * Get token symbol name from middleware
 */
export async function getTokenSymbolName(
  tokenAddress: Encoded.ContractAddress,
  middlewareUrl: string,
): Promise<string> {
  try {
    const data = await fetchJson(`${middlewareUrl}/v3/aex9/${tokenAddress}`);
    return data?.symbol || data?.name || 'BCL';
  } catch (error) {
    console.error('Error fetching token symbol:', error);
    return 'BCL';
  }
}

/**
 * Get current contract instances
 */
export function getContractInstances() {
  return {
    tokenSaleInstance,
    bondingCurveInstance,
  };
}
