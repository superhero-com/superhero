import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useInfiniteQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { ArrowUpRight, Search } from 'lucide-react';
import AddressAvatar from '@/components/AddressAvatar';
import { SuperheroApi } from '@/api/backend';
import { formatAddress } from '@/utils/address';
import { useDebouncedTrimmedSearch } from '@/hooks/useDebouncedValue';
import { DiscoveryNav, Story } from '@/features/discovery/Story';
import '@/features/discovery/Ranks.css';

const fields = {
  total_volume: 'volume',
  total_tx_count: 'trades',
  total_created_tokens: 'created',
  total_buy_tx_count: 'buys',
  total_sell_tx_count: 'sells',
  total_invitation_count: 'invited',
  total_claimed_invitation_count: 'claimed',
  total_revoked_invitation_count: 'revoked',
  created_at: 'newest',
};
type Field = keyof typeof fields;
type Person = { address:string; chain_name?:string; public_name?:string }
& Partial<Record<Field, number|string>>;
type Result = { items:Person[]; meta?:{ totalPages?:number } };

function amount(person: Person, key: Field) {
  const raw = person[key];
  if (raw == null) return '—';
  if (key === 'created_at') return new Date(raw).toLocaleDateString();
  return `${Number(raw).toLocaleString(undefined, { maximumFractionDigits: 2 })}${key === 'total_volume' ? ' AE' : ''}`;
}

const Accounts = () => {
  const { t } = useTranslation('discovery');
  const [input, setInput] = useState('');
  const search = useDebouncedTrimmedSearch(input, 250);
  const [orderBy, setField] = useState<Field>('total_volume');
  const [ascending, setDirection] = useState(false);
  const dates = orderBy === 'created_at';
  const limit = 20;
  const query = useInfiniteQuery({
    queryKey: ['account-directory', orderBy, ascending, search],
    initialPageParam: 1,
    queryFn: ({ pageParam }) => SuperheroApi.listAccounts({
      search, orderBy, orderDirection: ascending ? 'ASC' : 'DESC', limit, page: pageParam,
    }) as Promise<Result>,
    getNextPageParam: ({ items, meta }, _, page) => {
      const more = meta?.totalPages != null ? page < meta.totalPages : items.length === limit;
      return more ? page + 1 : undefined;
    },
  });
  const rows = query.data?.pages.flatMap((page) => page.items) || [];
  const other: Field = orderBy === 'total_tx_count' ? 'total_created_tokens' : 'total_tx_count';
  return (
    <div className="story-page rank-page">
      <DiscoveryNav />
      <Story section={t('people')} title={t('accounts')} intro={t('accountIntro')} art="rank" />
      <div className="rank-options account-options">
        <div className="story-input">
          <Search aria-hidden />
          <input type="search" value={input} placeholder={t('accountSearch')} aria-label={t('accountSearch')} onChange={(e) => setInput(e.target.value)} />
        </div>
        <label>
          {t('sort')}
          <select value={orderBy} onChange={(e) => setField(e.target.value as Field)}>
            {Object.entries(fields).map(([key, label]) => (
              <option key={key} value={key}>{t(label)}</option>
            ))}
          </select>
        </label>
        <label>
          {t('order')}
          <select value={ascending ? 'asc' : 'desc'} onChange={(e) => setDirection(e.target.value === 'asc')}>
            <option value="desc">{t(dates ? 'newer' : 'higher')}</option>
            <option value="asc">{t(dates ? 'older' : 'lower')}</option>
          </select>
        </label>
      </div>
      <div className="rank-list">
        {rows.map((person) => (
          <article className="rank-row" key={person.address}>
            <div className="rank-core person-row">
              <Link className="rank-who" to={`/users/${person.address}`}>
                <AddressAvatar address={person.address} size={44} borderRadius="50%" />
                <span>
                  <strong>
                    {person.chain_name
                      || (person.public_name !== person.address && person.public_name)
                      || formatAddress(person.address, 6)}
                  </strong>
                  <small>
                    {t('profile')}
                    <ArrowUpRight size={14} />
                  </small>
                </span>
              </Link>
              <div className="rank-figure">
                <small>{t(fields[other])}</small>
                <bdi>{amount(person, other)}</bdi>
              </div>
              <div className="rank-figure">
                <small>{t(fields[orderBy])}</small>
                <bdi>{amount(person, orderBy)}</bdi>
              </div>
              <Link to={`/trends/accounts/${person.address}`} className="rank-open">
                {t('pick')}
                <ArrowUpRight size={15} />
              </Link>
            </div>
          </article>
        ))}
      </div>
      <div className="rank-empty" role="status">
        {query.isFetching && t('loading')}
        {query.isSuccess && !rows.length && t('noAccounts')}
        {query.isError && <button className="story-button" type="button" onClick={() => query.refetch()}>{t('retry')}</button>}
        {query.hasNextPage && !query.isFetching && <button className="story-button" type="button" onClick={() => query.fetchNextPage()}>{t('more')}</button>}
      </div>
    </div>
  );
};

export default Accounts;
