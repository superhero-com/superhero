import { useQuery } from '@tanstack/react-query';
import { ArrowRight, ArrowUpRight, Plus } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { TokensService } from '@/api/generated';
import {
  formatAmount, tokenPrice, treasuryBalance,
} from '@/features/trending/components/TokenRanking/ranking';

const example = '/trends/tokens/MUSIC';

export const HomeSales = () => {
  const { t, i18n } = useTranslation('common');
  const { t: dao } = useTranslation('dao');
  const { t: trend } = useTranslation('trending');
  const { data } = useQuery({
    queryKey: ['TokensService.findByAddress', 'MUSIC'],
    queryFn: () => TokensService.findByAddress({ address: 'MUSIC' }),
    staleTime: 30_000,
    refetchInterval: 60_000,
    retry: false,
  });
  const price = data && tokenPrice(data);
  const treasury = data && treasuryBalance(data);
  const fund = data?.sale_address ? `/trends/dao/${data.sale_address}` : undefined;
  return (
    <section className="manifesto__sales" id="token-sales" aria-labelledby="sale-title" tabIndex={-1}>
      <div className="manifesto__music">
        <img src="/manifesto/music.webp" alt="" loading="lazy" />
        <div>
          <Link to={example} className="ink-title">
            #MUSIC
            <ArrowUpRight size={32} aria-hidden="true" />
          </Link>
          {data && (
            <dl>
              <div>
                <dt>{trend('createToken.price')}</dt>
                <dd dir="ltr">
                  {formatAmount(price)}
                  {price && ' AE'}
                </dd>
              </div>
              <div>
                <dt>{dao('voting.page.holders')}</dt>
                <dd>{data.holders_count?.toLocaleString(i18n.language) ?? '—'}</dd>
              </div>
              <div>
                <dt>{dao('treasury')}</dt>
                <dd dir="ltr">
                  {formatAmount(treasury)}
                  {treasury && ' AE'}
                </dd>
              </div>
            </dl>
          )}
          <nav aria-label="#MUSIC">
            <Link to={`${example}?openTrade=1`}>
              {t('homeSales.trade')}
              <ArrowUpRight size={16} />
            </Link>
            {fund && (
            <Link to={fund}>
              {t('homeSales.toFund')}
              <ArrowUpRight size={16} />
            </Link>
            )}
          </nav>
        </div>
      </div>
      <div className="manifesto__sales-copy">
        <p className="manifesto__kicker">{t('homeSales.saleHead')}</p>
        <h2 id="sale-title" className="ink-title">{t('homeSales.saleTitle')}</h2>
        <p>{t('homeSales.saleIntro')}</p>
        <p>{t('homeSales.saleDetails')}</p>
        <p className="manifesto__risk">{t('comic.risk')}</p>
        <div className="manifesto__links">
          <Link className="ink-action" to="/trends/tokens">
            {t('homeSales.seeSales')}
            <ArrowRight size={18} />
          </Link>
          <Link className="manifesto__text-link" to="/welcome?demo=music">
            {t('welcome.tryMusic')}
            <ArrowRight size={17} />
          </Link>
          <Link className="manifesto__text-link" to="/trends/create">
            <Plus size={17} />
            {t('homeSales.launchLink')}
          </Link>
        </div>
      </div>
    </section>
  );
};

const questions = [
  { id: 'wallet', to: '/get-ae', link: 'homeSales.get' },
  { id: 'creator', to: '/articles', link: 'homeSales.readArticles' },
  { id: 'rules', to: '/voting', link: 'nav.governance' },
  { id: 'rewards', to: '/trends/invite', link: 'nav.earnRewards' },
];

export const HomeGuide = () => {
  const { t } = useTranslation('common');
  return (
    <section className="manifesto__guide" aria-labelledby="welcome-title">
      <h2 className="ink-title" id="welcome-title">{t('homeSales.guide')}</h2>
      <div>
        {questions.map(({ id, to, link }) => (
          <details key={id}>
            <summary>
              {t(`homeSales.${id}Q`)}
              <Plus size={20} aria-hidden="true" />
            </summary>
            <p>{t(`homeSales.${id}A`)}</p>
            <Link className="manifesto__text-link" to={to}>
              {t(link)}
              <ArrowUpRight size={17} aria-hidden="true" />
            </Link>
          </details>
        ))}
      </div>
    </section>
  );
};
