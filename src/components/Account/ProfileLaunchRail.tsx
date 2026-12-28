import { ArrowRight, ArrowUpRight } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Tag } from '@/components/layout/app-header/InkIcons';
import { formatAmount, holderCount } from '@/features/trending/components/TokenRanking/ranking';
import { profileLaunchQuery } from './profileLaunchQuery';

const ProfileLaunchRail = ({ address }: { address: string }) => {
  const { t } = useTranslation('common');
  const [params] = useSearchParams();
  // Observe only. The profile loads this page once the address is resolved and valid.
  const { data } = useQuery({ ...profileLaunchQuery(address), enabled: false });
  const launches = data?.items?.filter((token) => token.name && !token.unlisted).slice(0, 4);
  if (!launches?.length || params.get('tab') === 'created') return null;

  return (
    <section className="rail-card hero-launches" aria-labelledby="profile-launches">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
        <h2 id="profile-launches">{t('account.launchedHashtags')}</h2>
        <Link to="?tab=created" className="hero-launches__all">
          {t('account.allLaunches')}
          <ArrowRight size={14} aria-hidden className="rtl:rotate-180" />
        </Link>
      </div>
      {launches.map((token) => {
        const holders = holderCount(token);
        return (
          <Link
            key={token.address}
            className="hero-launch"
            to={`/trends/tokens/${encodeURIComponent(token.name)}`}
          >
            <span><Tag size={21} aria-hidden /></span>
            <bdi className="truncate" title={token.name}>{`#${token.name}`}</bdi>
            {holders && (
              <small>
                {t('social:home.holders')}
                {' · '}
                <bdi dir="ltr">{formatAmount(holders, true)}</bdi>
              </small>
            )}
            <ArrowUpRight size={16} aria-hidden />
          </Link>
        );
      })}
    </section>
  );
};

export default ProfileLaunchRail;
