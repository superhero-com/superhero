import type BigNumber from 'bignumber.js';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import {
  ArrowDownLeft, ArrowRight, ArrowUpRight, RefreshCw,
} from 'lucide-react';
import type { PairDto, PairTransactionDto } from '@/api/generated';
import { useAeSdk } from '@/hooks';
import { CONFIG } from '@/config';
import { ConnectWalletButton } from '@/components/ConnectWalletButton';
import { formatAddress } from '@/utils/address';
import { useLiquidityPositions } from '@/features/dex/hooks/useLiquidityPositions';
import { Story } from './Story';
import { getPoolActivity, positionSnapshot } from './poolActivity';
import { poolReturns, Snapshot } from './poolReturns';
import './Portfolio.css';

const samplePair = {
  address: 'example',
  token0: { symbol: 'AE', decimals: 0, address: 'AE' },
  token1: { symbol: 'XYZ', decimals: 0, address: 'XYZ' },
} as PairDto;

const example = [false, true].map((deposit) => ({
  pair: samplePair,
  tx_type: deposit ? 'add_liquidity_ae' : 'remove_liquidity_ae',
  tx_hash: deposit ? 'in' : 'out',
  pair_mint_info: {
    type: deposit ? 'PairMint' : 'PairBurn',
    amount0: deposit ? '100' : '20',
    amount1: deposit ? '100' : '20',
  },
})) as PairTransactionDto[];

function show(value:BigNumber) {
  if (value.isZero()) return '0';
  if (value.abs().lt('0.000001')) return value.toPrecision(4);
  return value.precision(8).toFormat();
}

const Performance = ({
  pair, rows, live, verified, sample = false, explorer,
}: {
  pair:PairDto; rows:PairTransactionDto[]; live:Snapshot|null; verified:boolean;
  sample?:boolean; explorer?:string;
}) => {
  const { t } = useTranslation('discovery');
  const [filter, setFilter] = useState('all');
  const [limit, setLimit] = useState(8);
  const quote = pair.token1.address === CONFIG.DEX_WAE ? 1 : 0;
  const symbols = [pair.token0.symbol, pair.token1.symbol];
  const unit = symbols[quote];
  const {
    current, deposits, withdrawals, comparison, movements, incomplete,
  } = poolReturns(pair, rows, live, quote, verified);
  const visible = movements.filter((row) => filter === 'all' || filter === row.kind);
  const sums = [
    { key: 'deposit', assets: incomplete ? null : deposits },
    { key: 'withdraw', assets: incomplete ? null : withdrawals },
    { key: 'current', assets: current },
  ];
  const maximum = comparison && (comparison.actual.gt(comparison.holding)
    ? comparison.actual : comparison.holding);
  return (
    <>
      <div className="lp-baskets">
        {sums.map(({ key, assets }) => (
          <article key={key}>
            <small>{t(key)}</small>
            {assets ? assets.map((v, i) => (
              <bdi key={symbols[i] + i.toString()} title={v.toFixed()}>
                {show(v)}
                {' '}
                {symbols[i]}
              </bdi>
            )) : '—'}
          </article>
        ))}
      </div>
      {incomplete && <p role="alert">{t('missingEvents')}</p>}
      {comparison && maximum ? (
        <div className="lp-compare">
          <div>
            {([['totalPool', comparison.actual], ['totalHeld', comparison.holding]] as const)
              .map(([label, value]) => (
                <div className="lp-bar" key={label}>
                  <p>
                    {t(label)}
                    <bdi>
                      {show(value)}
                      {' '}
                      {unit}
                    </bdi>
                  </p>
                  <div><i style={{ width: `${value.div(maximum).times(100).toNumber()}%` }} /></div>
                </div>
              ))}
            <small>
              {t('quotePrice')}
              {' '}
              ·
              {' '}
              <bdi>
                1
                {' '}
                {symbols[1 - quote]}
                {' '}
                ≈
                {' '}
                {show(comparison.price)}
                {' '}
                {unit}
              </bdi>
            </small>
          </div>
          <div className="lp-difference">
            <small>{t('earned')}</small>
            <strong>
              {show(comparison.earned)}
              {' '}
              {unit}
            </strong>
            <small>{t('better')}</small>
            <strong data-down={comparison.difference.isNegative()}>
              <bdi>
                {show(comparison.difference)}
                {' '}
                {unit}
                {' '}
                (
                {show(comparison.percent)}
                %)
              </bdi>
            </strong>
          </div>
        </div>
      ) : <p role="status" className="lp-alert">{t('incomplete')}</p>}
      <details className="lp-method">
        <summary>{t('method')}</summary>
        <p>{t('basis')}</p>
        <p>{t('methodText')}</p>
      </details>
      <h2 className="story-heading">{t('events')}</h2>
      <div className="story-tabs" role="group" aria-label={t('historyFilter')}>
        {['all', 'deposit', 'withdraw'].map((id) => (
          <button key={id} type="button" aria-pressed={filter === id} onClick={() => { setFilter(id); setLimit(8); }}>{t(id)}</button>
        ))}
      </div>
      {!visible.length && <p>{t('noEvents')}</p>}
      {visible.slice(0, limit).map((event) => (
        <div className={`lp-event lp-${event.kind}`} key={event.hash}>
          {event.kind === 'deposit' ? <ArrowDownLeft aria-hidden /> : <ArrowUpRight aria-hidden />}
          <div>
            <strong>{t(event.kind)}</strong>
            {event.date && <small>{new Date(event.date).toLocaleString()}</small>}
          </div>
          <div>
            {event.assets.map((v, i) => (
              <bdi key={symbols[i] + i.toString()} title={v.toFixed()}>
                {show(v)}
                {' '}
                {symbols[i]}
              </bdi>
            ))}
          </div>
          {!sample && explorer && (
            <a href={`${explorer}/transactions/${encodeURIComponent(event.hash)}`} aria-label={t('inspect')} target="_blank" rel="noreferrer">
              <ArrowUpRight aria-hidden />
            </a>
          )}
        </div>
      ))}
      {visible.length > 8 && (
        <button className="story-button" type="button" onClick={() => setLimit(limit >= visible.length ? 8 : limit + 8)}>
          {t(limit >= visible.length ? 'viewLess' : 'more')}
        </button>
      )}
    </>
  );
};

const Example = () => {
  const { t } = useTranslation('discovery');
  const [moved, setMoved] = useState(false);
  const live = {
    token0: 'AE',
    token1: 'XYZ',
    balance: 1n,
    totalSupply: 100n,
    reserve0: moved ? 4400n : 8800n,
    reserve1: moved ? 17600n : 8800n,
  };
  return (
    <section className="lp-example">
      <span className="story-label">{t('demo')}</span>
      <h2 className="story-heading">AE / XYZ</h2>
      <p>{t('exampleHint')}</p>
      <div className="story-tabs">
        <button type="button" aria-pressed={!moved} onClick={() => setMoved(false)}>{t('sampleBefore')}</button>
        <button type="button" aria-pressed={moved} onClick={() => setMoved(true)}>{t('sampleAfter')}</button>
      </div>
      <small>{t('demoOnly')}</small>
      <Performance pair={samplePair} rows={example} live={live} verified sample />
    </section>
  );
};

const MyPools = ({ account }: { account:string }) => {
  const { t } = useTranslation('discovery');
  const { sdk, activeNetwork } = useAeSdk();
  const [selected, setSelected] = useState('');
  const {
    positions, loading, error, refreshPositions,
  } = useLiquidityPositions();
  const history = useQuery({
    queryKey: ['pool-activity', CONFIG.DEX_FACTORY, account],
    queryFn: ({ signal }) => getPoolActivity(account, signal),
    staleTime: 30_000,
    retry: 1,
  });
  const pairs = new Map<string, PairDto>();
  positions.forEach(({ pair }) => pairs.set(pair.address, pair));
  history.data?.forEach(({ pair }) => pairs.set(pair.address, pair));
  const addresses = [...pairs.keys()];
  const active = pairs.has(selected) ? selected : addresses[0];
  const pair = pairs.get(active);
  const rows = history.data?.filter((row) => row.pair.address === active) || [];
  const snapshot = useQuery({
    queryKey: ['pool-comparison', CONFIG.DEX_FACTORY, account, active, history.dataUpdatedAt],
    queryFn: ({ signal }) => positionSnapshot(sdk, active, account, rows, signal),
    enabled: !!sdk && !!pair && history.isSuccess && !history.isFetching,
    retry: 1,
    staleTime: 30_000,
  });
  const busy = loading || history.isFetching || snapshot.isFetching;
  const failed = error || history.isError || snapshot.isError;
  const refresh = async () => {
    await Promise.allSettled([history.refetch(), refreshPositions()]);
  };
  return (
    <section className="lp-positions">
      <div className="lp-head">
        <h2 className="story-heading">{t('myPools')}</h2>
        <button className="story-button" disabled={busy} type="button" onClick={refresh}>
          <RefreshCw size={15} />
          {t('refresh')}
        </button>
      </div>
      {busy && <p role="status">{t('loadingPools')}</p>}
      {failed && <p className="lp-alert" role="alert">{t('loadError')}</p>}
      {!busy && !failed && !pair && <p>{t('noPools')}</p>}
      {pair && !history.isError && history.data && (
        <>
          <div className="lp-head">
            <select aria-label={t('choosePair')} value={active} onChange={(e) => setSelected(e.target.value)}>
              {[...pairs.values()].map((pool) => (
                <option key={pool.address} value={pool.address}>
                  {pool.token0.symbol}
                  {' '}
                  /
                  {pool.token1.symbol}
                  {' '}
                  ·
                  {formatAddress(pool.address, 4)}
                </option>
              ))}
            </select>
            <Link to={`/defi/explore/pools/${active}`}>
              {t('details')}
              {' '}
              <ArrowRight size={15} />
            </Link>
          </div>
          {snapshot.isSuccess && !busy && (
          <small>
            {t('checked')}
            {' '}
            ·
            {' '}
            {new Date(snapshot.dataUpdatedAt).toLocaleString()}
          </small>
          )}
          {!busy && (
            <Performance
              key={active}
              pair={pair}
              rows={rows}
              live={snapshot.isError ? null : snapshot.data?.live ?? null}
              verified={!failed && !!snapshot.data?.verified}
              explorer={activeNetwork?.explorerUrl}
            />
          )}
        </>
      )}
      {!busy && !pair && !failed && (
      <details className="lp-method">
        <summary>{t('sample')}</summary>
        <Example />
      </details>
      )}
    </section>
  );
};

const Portfolio = () => {
  const { t } = useTranslation('discovery');
  const { activeAccount } = useAeSdk();
  return (
    <div className="story-page lp-page">
      <Story section={t('liquid')} title={t('poolPortfolio')} intro={t('heroPool')} art="hold">
        <div className="story-actions">
          <Link to="/defi/pool">
            {t('managePools')}
            <ArrowRight />
          </Link>
        </div>
      </Story>
      {activeAccount ? <MyPools key={activeAccount} account={activeAccount} /> : (
        <>
          <div className="lp-head lp-connect">
            <p>{t('accountHint')}</p>
            <ConnectWalletButton label={t('dex:swapCard.connectWallet')} />
          </div>
          <Example />
        </>
      )}
    </div>
  );
};

export default Portfolio;
