import {
  useCallback, useEffect, useRef, useState,
} from 'react';
import { DAO, initFallBack, TokenSale } from 'bctsl-sdk';
import { Encoded, toAe, Contract } from '@aeternity/aepp-sdk';
import type { ContractMethodsBase } from '@aeternity/aepp-sdk';
import { useAeSdk } from '@/hooks/useAeSdk';
import { useAtom } from 'jotai';
import { activeAccountAtom } from '@/atoms/accountAtoms';

export interface UseDaoProps {
  tokenSaleAddress: Encoded.ContractAddress;
}

export interface DAOState {
    factory: Encoded.ContractAddress;
    token_sale: Encoded.ContractAddress;
    vote_timeout: bigint;
    votes: Map<bigint, [boolean, Encoded.ContractAddress]>;
}

export function useDao({ tokenSaleAddress }: UseDaoProps) {
  const { sdk } = useAeSdk();
  const [activeAccount] = useAtom(activeAccountAtom);

  // Refs for contract instances
  const tokenSaleFactoryRef = useRef<TokenSale>(undefined);
  const tokenInstanceRef = useRef<Contract<ContractMethodsBase>>(undefined);
  const daoRef = useRef<DAO>(undefined);
  // The contracts are bound to the SDK they were created with. Connecting a wallet swaps the
  // read-only SDK for the wallet one, so they are rebuilt then.
  const boundSdkRef = useRef<unknown>(undefined);
  // Counts the inits. An older one that finishes later must not overwrite the contracts of the
  // newest or report `loaded` for it.
  const latestInitRef = useRef(0);

  // State
  const [state, setState] = useState<DAOState>();
  const [balance, setBalance] = useState<number>();
  const [tokenSupply, setTokenSupply] = useState<bigint>();
  const [accountBalance, setAccountBalance] = useState<{ account: string; amount: bigint }>();
  // Reads finish in any order: one for an account that is no longer active is dropped.
  const activeAccountRef = useRef(activeAccount);
  activeAccountRef.current = activeAccount;
  const [tokenMetaInfo, setTokenMetaInfo] = useState<{ symbol: string; decimals: bigint }>();
  const [loaded, setLoaded] = useState(false);

  const updateState = useCallback(async () => {
    const dao = daoRef.current;
    if (!tokenInstanceRef.current || !dao) return;
    // Reads of a DAO that was replaced meanwhile are dropped.
    const isCurrentDao = () => daoRef.current?.address === dao.address;

    try {
      // Get token supply
      const supplyResult = await tokenInstanceRef.current.total_supply();
      setTokenSupply(supplyResult.decodedResult);

      // Get token meta info
      const metaResult = await tokenInstanceRef.current.meta_info();
      setTokenMetaInfo(metaResult.decodedResult);

      // Get DAO state
      const daoState = await dao.state();
      if (isCurrentDao()) setState(daoState);

      // Get DAO balance
      const balanceAettos = await dao.balanceAettos();
      if (isCurrentDao()) setBalance(Number(toAe(balanceAettos || 0)));

      // Get user token balance if account is active
      if (activeAccount) {
        const balanceResult = await tokenInstanceRef.current.balance(activeAccount);
        if (activeAccountRef.current === activeAccount) {
          setAccountBalance({ account: activeAccount, amount: balanceResult.decodedResult || 0n });
        }
      }
    } catch {
      // Ignore DAO state update errors
    }
  }, [activeAccount]);

  const init = useCallback(async () => {
    if (!sdk) return;
    latestInitRef.current += 1;
    const run = latestInitRef.current;

    try {
      const factory = tokenSaleFactoryRef.current && boundSdkRef.current === sdk
        ? tokenSaleFactoryRef.current
        : await initFallBack(sdk, tokenSaleAddress);
      const tokenInstance = await factory.tokenContractInstance();
      // Looked up every time: a passed Change DAO vote moves the sale to another DAO.
      const dao = await factory.checkAndGetDAO();
      if (run !== latestInitRef.current) return;
      if (daoRef.current && daoRef.current.address !== dao.address) {
        setState(undefined);
        setBalance(undefined);
        setLoaded(false);
      }
      // Bound only once all three are built, so a failed rebuild is retried on the next init.
      tokenSaleFactoryRef.current = factory;
      tokenInstanceRef.current = tokenInstance;
      daoRef.current = dao;
      boundSdkRef.current = sdk;
    } catch {
      // The contracts it already has, if any, can still be read.
    }
    if (run !== latestInitRef.current) return;

    await updateState();
    if (run === latestInitRef.current) setLoaded(true);
  }, [sdk, tokenSaleAddress, updateState]);

  // Initialize when tokenSaleAddress or sdk changes
  useEffect(() => {
    init();
  }, [init]);

  return {
    tokenSaleFactoryRef: tokenSaleFactoryRef.current,
    tokenInstanceRef: tokenInstanceRef.current,
    dao: daoRef.current,
    state,
    balance,
    tokenSupply,
    userTokenBalance: accountBalance?.account === activeAccount
      ? accountBalance?.amount
      : undefined,
    tokenMetaInfo,
    loaded,
    updateState,
    init,
  };
}
