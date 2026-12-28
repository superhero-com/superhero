/* eslint-disable
  react/function-component-definition,
  react/button-has-type,
  jsx-a11y/label-has-associated-control,
  no-nested-ternary
*/
import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import AppSelect, { Item as AppSelectItem } from '@/components/inputs/AppSelect';
import DexTabs from '../components/dex/DexTabs';
import TokenTable from '../components/explore/components/TokenListTable';
import { useTokenList } from '../components/explore/hooks/useTokenList';
import { usePairList } from '../components/explore/hooks/usePairList';
import { useTransactionList } from '../components/explore/hooks/useTransactionList';
import { CONFIG } from '../config';

export default function ExploreRefactored() {
  const { t } = useTranslation('explore');
  const navigate = useNavigate();
  const [active, setActive] = useState<'Tokens' | 'Pairs' | 'Transactions'>('Tokens');

  // Hooks for different data types
  const tokenList = useTokenList();
  const pairList = usePairList();
  const transactionList = useTransactionList();

  return (
    <div className="ui-page max-w-[1400px] mx-auto p-4 md:p-5">
      <DexTabs />

      {/* Header */}
      <div className="mb-6">
        <h1 className="ui-page-title mb-2">
          {t('exploreTitle')}
        </h1>
        <p className="text-base text-white/80 m-0 leading-relaxed">
          {t('exploreDescription')}
        </p>
      </div>

      {/* Tab Navigation */}
      <div className="flex flex-wrap gap-0.5 mb-6 border-b border-gray-600">
        <button
          onClick={() => setActive('Tokens')}
          className={`px-6 py-3 border-none cursor-pointer text-base font-semibold transition-all ${
            active === 'Tokens'
              ? 'bg-gray-800 text-white border-b-2 border-blue-500'
              : 'bg-transparent text-gray-400 hover:text-white'
          }`}
        >
          {t('tokens')}
        </button>
        <button
          onClick={() => setActive('Pairs')}
          className={`px-6 py-3 border-none cursor-pointer text-base font-semibold transition-all ${
            active === 'Pairs'
              ? 'bg-gray-800 text-white border-b-2 border-blue-500'
              : 'bg-transparent text-gray-400 hover:text-white'
          }`}
        >
          {t('pools')}
        </button>
        <button
          onClick={() => setActive('Transactions')}
          className={`px-6 py-3 border-none cursor-pointer text-base font-semibold transition-all ${
            active === 'Transactions'
              ? 'bg-gray-800 text-white border-b-2 border-blue-500'
              : 'bg-transparent text-gray-400 hover:text-white'
          }`}
        >
          {t('transactions')}
        </button>
      </div>

      {/* Content */}
      {active === 'Tokens' && (
        <div>
          <div className="mb-4">
            <h2 className="text-xl font-semibold text-white m-0 mb-2">
              {t('allTokens')}
            </h2>
            <p className="text-sm text-white/70 m-0">
              {t('allTokensDescription')}
            </p>
          </div>

          {tokenList.error && (
            <div role="alert">
              <p>{t('dex:tokenExplorer.unavailable')}</p>
              <button type="button" onClick={tokenList.refresh}>{t('dex:tokenExplorer.retry')}</button>
            </div>
          )}
          {!tokenList.error && (
            <TokenTable
              tokens={tokenList.tokens}
              sort={tokenList.sort}
              onSortChange={tokenList.toggleSort}
              search={tokenList.search}
              onSearchChange={tokenList.setSearch}
              loading={tokenList.loading}
            />
          )}
        </div>
      )}

      {active === 'Pairs' && (
        <div>
          <div className="mb-4">
            <h2 className="text-xl font-semibold text-white m-0 mb-2">
              {t('liquidityPools')}
            </h2>
            <p className="text-sm text-white/70 m-0">
              {t('liquidityPoolsDescription')}
            </p>
          </div>

          <div className="overflow-x-auto">
            {/* Controls */}
            <div className="flex flex-wrap gap-2 items-center mb-4">
              <label className="text-xs opacity-85 text-white/80">{t('sortBy')}</label>
              <AppSelect
                value={pairList.sort.key as string}
                onValueChange={(v) => pairList.toggleSort(v as any)}
                triggerClassName="px-2 py-1.5 rounded-md bg-[#1a1a23] text-white border border-gray-600 text-sm focus:outline-none focus:border-blue-500"
                contentClassName="bg-[#1a1a23] border-gray-600"
              >
                <AppSelectItem value="transactions">{t('txCount')}</AppSelectItem>
                <AppSelectItem value="pair">{t('pair')}</AppSelectItem>
                <AppSelectItem value="address">{t('address')}</AppSelectItem>
              </AppSelect>
              <button
                onClick={() => pairList.toggleSort(pairList.sort.key)}
                className="px-2 py-1.5 rounded-md border border-gray-600 bg-gray-800 text-white text-sm hover:bg-gray-700 transition-colors"
              >
                {pairList.sort.asc ? '↑' : '↓'}
              </button>
              <input
                placeholder={t('filterPools')}
                value={pairList.search}
                onChange={(e) => pairList.setSearch(e.target.value)}
                className="ml-auto px-2 py-1.5 rounded-md bg-[#1a1a23] text-white border border-gray-600 min-w-[200px] text-sm placeholder-white/50 focus:outline-none focus:border-blue-500"
              />
            </div>

            {/* Pairs Table */}
            <table className="w-full border-collapse bg-white/5 rounded-lg overflow-hidden">
              <thead>
                <tr className="border-b border-gray-600 bg-white/10">
                  <th className="text-left p-3 text-xs opacity-80 text-white/80">{t('pair')}</th>
                  <th className="text-left p-3 text-xs opacity-80 text-white/80">{t('address')}</th>
                  <th className="text-center p-3 text-xs opacity-80 text-white/80">{t('txShort')}</th>
                  <th className="text-right p-3 text-xs opacity-80 text-white/80">{t('tvlUsd')}</th>
                  <th className="text-right p-3 text-xs opacity-80 text-white/80">{t('vol24h')}</th>
                  <th className="text-center p-3 text-xs opacity-80 text-white/80">{t('actions')}</th>
                </tr>
              </thead>
              <tbody>
                {pairList.pairs.map((pair) => (
                  <tr key={pair.address} style={{ borderBottom: '1px solid #1a1a23' }}>
                    <td style={{ padding: '12px 8px' }}>
                      <button
                        onClick={() => navigate(`/explore/tokens/${pair.token0 || pair.token0Address}`)}
                        style={{
                          color: 'white',
                          textDecoration: 'underline',
                          background: 'none',
                          border: 'none',
                          cursor: 'pointer',
                          fontSize: 14,
                          fontWeight: 500,
                        }}
                      >
                        {pair.token0Symbol}
                      </button>
                      {' / '}
                      <button
                        onClick={() => navigate(`/explore/tokens/${pair.token1 || pair.token1Address}`)}
                        style={{
                          color: 'white',
                          textDecoration: 'underline',
                          background: 'none',
                          border: 'none',
                          cursor: 'pointer',
                          fontSize: 14,
                          fontWeight: 500,
                        }}
                      >
                        {pair.token1Symbol}
                      </button>
                    </td>
                    <td style={{ padding: '12px 8px', fontFamily: 'monospace', fontSize: 12 }}>
                      <button
                        onClick={() => navigate(`/explore/pools/${pair.address}`)}
                        style={{
                          color: 'white',
                          textDecoration: 'underline',
                          background: 'none',
                          border: 'none',
                          cursor: 'pointer',
                          marginRight: 8,
                        }}
                      >
                        {pair.address}
                      </button>
                      {CONFIG.EXPLORER_URL && (
                        <a
                          href={`${CONFIG.EXPLORER_URL.replace(/\/$/, '')}/contracts/${pair.address}`}
                          target="_blank"
                          rel="noreferrer"
                          style={{ color: '#8bc9ff', textDecoration: 'underline' }}
                        >
                          {t('view')}
                        </a>
                      )}
                    </td>
                    <td style={{ textAlign: 'center', padding: '12px 8px', fontSize: 14 }}>
                      {pair.transactions || 0}
                    </td>
                    <td style={{ textAlign: 'right', padding: '12px 8px', fontSize: 14 }}>
                      {pair.tvlUsd != null ? Number(pair.tvlUsd).toLocaleString() : (pair.tvl != null ? Number(pair.tvl).toLocaleString() : '-')}
                    </td>
                    <td style={{ textAlign: 'right', padding: '12px 8px', fontSize: 14 }}>
                      {pair.volume24h != null ? Number(pair.volume24h).toLocaleString() : '-'}
                    </td>
                    <td style={{ textAlign: 'center', padding: '12px 8px' }}>
                      <div style={{ display: 'flex', gap: 4, justifyContent: 'center' }}>
                        <button
                          onClick={() => navigate(`/defi/swap?from=${pair.token0 || pair.token0Address}&to=${pair.token1 || pair.token1Address}`)}
                          style={{
                            padding: '4px 8px',
                            borderRadius: 6,
                            border: '1px solid #3a3a4a',
                            background: '#2a2a39',
                            color: 'white',
                            cursor: 'pointer',
                            fontSize: 12,
                          }}
                        >
                          {t('swap')}
                        </button>
                        <button
                          onClick={() => navigate(`/defi/pool?from=${pair.token0 || pair.token0Address}&to=${pair.token1 || pair.token1Address}`)}
                          style={{
                            padding: '4px 8px',
                            borderRadius: 6,
                            border: '1px solid #3a3a4a',
                            background: '#2a2a39',
                            color: 'white',
                            cursor: 'pointer',
                            fontSize: 12,
                          }}
                        >
                          {t('add')}
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>

            {pairList.pairs.length === 0 && !pairList.loading && (
              <div style={{ textAlign: 'center', padding: 40, opacity: 0.7 }}>
                {t('noPoolsFound')}
              </div>
            )}
          </div>
        </div>
      )}

      {active === 'Transactions' && (
        <div>
          <div style={{ marginBottom: 16 }}>
            <h2 style={{
              fontSize: 20,
              fontWeight: 600,
              color: 'white',
              margin: '0 0 8px 0',
            }}
            >
              {t('recentTransactions')}
            </h2>
            <p style={{
              fontSize: 14,
              opacity: 0.7,
              margin: 0,
            }}
            >
              {t('trackRecentDescription')}
            </p>
          </div>

          <div style={{ overflowX: 'auto' }}>
            {/* Controls */}
            <div style={{
              display: 'flex',
              gap: 8,
              alignItems: 'center',
              marginBottom: 16,
            }}
            >
              <label style={{ fontSize: 12, opacity: 0.85 }}>{t('type')}</label>
              <AppSelect
                value={transactionList.type as string}
                onValueChange={(v) => transactionList.setType(v as any)}
                triggerClassName="px-2 py-1.5 rounded-md bg-[#1a1a23] text-white border border-gray-600 text-sm focus:outline-none"
                contentClassName="bg-[#1a1a23] border-gray-600"
              >
                <AppSelectItem value="all">{t('all')}</AppSelectItem>
                <AppSelectItem value="swap">{t('swaps')}</AppSelectItem>
                <AppSelectItem value="add">{t('adds')}</AppSelectItem>
                <AppSelectItem value="remove">{t('removes')}</AppSelectItem>
              </AppSelect>
              <label style={{ fontSize: 12, opacity: 0.85, marginLeft: 8 }}>{t('window')}</label>
              <AppSelect
                value={transactionList.window as string}
                onValueChange={(v) => transactionList.setWindow(v as any)}
                triggerClassName="px-2 py-1.5 rounded-md bg-[#1a1a23] text-white border border-gray-600 text-sm focus:outline-none"
                contentClassName="bg-[#1a1a23] border-gray-600"
              >
                <AppSelectItem value="24h">{t('window24h')}</AppSelectItem>
                <AppSelectItem value="7d">{t('window7d')}</AppSelectItem>
              </AppSelect>
            </div>

            {/* Transactions Table */}
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead>
                <tr style={{ borderBottom: '1px solid #3a3a4a' }}>
                  <th style={{
                    textAlign: 'left', padding: '12px 8px', fontSize: 12, opacity: 0.8,
                  }}
                  >
                    {t('type')}
                  </th>
                  <th style={{
                    textAlign: 'left', padding: '12px 8px', fontSize: 12, opacity: 0.8,
                  }}
                  >
                    {t('pair')}
                  </th>
                  <th style={{
                    textAlign: 'right', padding: '12px 8px', fontSize: 12, opacity: 0.8,
                  }}
                  >
                    {t('amountIn')}
                  </th>
                  <th style={{
                    textAlign: 'right', padding: '12px 8px', fontSize: 12, opacity: 0.8,
                  }}
                  >
                    {t('amountOut')}
                  </th>
                  <th style={{
                    textAlign: 'left', padding: '12px 8px', fontSize: 12, opacity: 0.8,
                  }}
                  >
                    {t('transaction')}
                  </th>
                </tr>
              </thead>
              <tbody>
                {transactionList.transactions.map((tx) => (
                  <tr
                    key={tx.txHash || `${tx.type}-${tx.tokenInSymbol}-${tx.tokenOutSymbol}-${tx.amountIn}-${tx.amountOut}`}
                    style={{ borderBottom: '1px solid #1a1a23' }}
                  >
                    <td style={{ padding: '12px 8px', fontSize: 14 }}>
                      <span style={{
                        padding: '2px 6px',
                        borderRadius: 4,
                        fontSize: 12,
                        fontWeight: 600,
                        background: tx.type === 'swap' ? '#4caf50' : tx.type === 'add' ? '#2196f3' : '#ff9800',
                        color: 'white',
                      }}
                      >
                        {tx.type || tx.event || '-'}
                      </span>
                    </td>
                    <td style={{ padding: '12px 8px', fontSize: 14 }}>
                      {tx.tokenInSymbol || tx.token0Symbol}
                      {' '}
                      /
                      {tx.tokenOutSymbol || tx.token1Symbol}
                    </td>
                    <td style={{ textAlign: 'right', padding: '12px 8px', fontSize: 14 }}>
                      {tx.amountIn || '-'}
                    </td>
                    <td style={{ textAlign: 'right', padding: '12px 8px', fontSize: 14 }}>
                      {tx.amountOut || '-'}
                    </td>
                    <td style={{ padding: '12px 8px', fontFamily: 'monospace', fontSize: 12 }}>
                      {tx.txHash && CONFIG.EXPLORER_URL ? (
                        <a
                          href={`${CONFIG.EXPLORER_URL.replace(/\/$/, '')}/transactions/${tx.txHash}`}
                          target="_blank"
                          rel="noreferrer"
                          style={{ color: '#8bc9ff', textDecoration: 'underline' }}
                        >
                          {tx.txHash}
                        </a>
                      ) : (tx.txHash || '-')}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>

            {transactionList.transactions.length === 0 && !transactionList.loading && (
              <div style={{ textAlign: 'center', padding: 40, opacity: 0.7 }}>
                {t('noTransactionsFound')}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
