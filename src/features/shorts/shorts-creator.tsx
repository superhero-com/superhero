import type { CSSProperties, ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import AddressAvatar from '@/components/AddressAvatar';
import ProfileIdentity from '@/features/social/components/ProfileIdentity';
import { useChainName } from '@/hooks/useChainName';
import { AccountsService } from '@/api/generated';
import { formatAddress } from '@/utils/address';
import {
  getLinkedPreferredAensName, getLinkedXUsername, isXLinked, type AccountAggregate,
} from '@/api/backend';

export const HiddenCreator = ({ address }: { address: string }) => {
  const { chainName } = useChainName(address);
  return <Link className="sh-address" to={`/users/${address}`}>{chainName || address}</Link>;
};

export const ShortsCreatorAvatar = ({ address, size = 44 }: { address: string; size?: number }) => {
  const { t } = useTranslation('shorts');
  return (
    <Link className="sv-creator-avatar" to={`/users/${address}`} aria-label={t('player.creator', { address })}>
      <AddressAvatar address={address} size={size} borderRadius="14px" />
    </Link>
  );
};

/** The same identity hierarchy and address chip as the main profile. */
export const ShortsCreator = ({
  address, enabled = true, compact = false, children,
}: { address: string; enabled?: boolean; compact?: boolean; children?: ReactNode }) => {
  const { chainName } = useChainName(address, { lookup: enabled });
  const { data } = useQuery<AccountAggregate>({
    queryKey: ['AccountsService.getAccount', address],
    // The generated DTO predates the account links/profile aggregate used by profiles.
    queryFn: async () => (
      await AccountsService.getAccount({ address }) as unknown as AccountAggregate
    ),
    enabled,
    staleTime: 10_000,
    retry: 1,
  });
  const displayName = (getLinkedPreferredAensName(data) || data?.public_name || chainName || '').trim() || address;
  const commentName = (getLinkedPreferredAensName(data) || chainName || '').trim();
  return (
    <div className="sv-creator">
      <ShortsCreatorAvatar address={address} />
      <div className="sv-creator-identity" style={{ '--sv-address-length': address.length } as CSSProperties}>
        {compact ? (
          <>
            <Link className="sh-comment-author" to={`/users/${address}`} title={address}>
              {commentName || formatAddress(address, 6)}
            </Link>
            {children}
          </>
        ) : (
          <ProfileIdentity
            headingAs="h3"
            nameHref={`/users/${address}`}
            nameAction={children}
            address={address}
            displayName={displayName}
            handle={chainName}
            isVerified={isXLinked(data)}
            verifiedUsername={getLinkedXUsername(data)}
            ownProfile={false}
          />
        )}
      </div>
    </div>
  );
};
