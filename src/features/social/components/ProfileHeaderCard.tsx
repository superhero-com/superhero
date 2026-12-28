import { type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowLeft } from 'lucide-react';
// eslint-disable-next-line import/no-named-as-default
import AddressAvatarWithChainName from '@/@components/Address/AddressAvatarWithChainName';
import { ProfileImageButton } from '@/features/profile-images/ProfileImageButton';
import { ProfileImageStatus } from '@/features/profile-images/ProfileImageStatus';
import ProfileActionBar from './ProfileActionBar';
import ProfileBand, { profileScene } from './ProfileBand';
import ProfileCoverActions from './ProfileCoverActions';
import ProfileIdentity from './ProfileIdentity';
import ProfileFirstActivity from './ProfileFirstActivity';
import ProfileSocialStats from './ProfileSocialStats';

interface ProfileHeaderCardProps {
  address: string;
  displayName: string;
  handle?: string | null;
  isVerified: boolean;
  verifiedUsername?: string | null;
  bio?: string;
  site?: string | null;
  ownProfile: boolean;
  followersCount?: number | null;
  followingCount?: number | null;
  countsStatus?: 'loading' | 'ready' | 'error';
  postsCount?: number | null;
  onBack: () => void;
  onEdit: () => void;
  onEditBio: () => void;
  onTip: () => void;
  onPostsClick: () => void;
  errorSlotRef?: RefObject<HTMLElement | null>;
}

// Keep the avatar separated from the cover and identity.
const Avatar = ({
  address, size, className, editable,
}: {
  address: string;
  size: number;
  className?: string;
  editable?: boolean;
}) => (
  <div
    className={`hero-avatar ${className || ''}`}
  >
    <AddressAvatarWithChainName
      address={address}
      size={size}
      showAddressAndChainName={false}
      avatarBorderRadius="10px"
      isHoverEnabled={!editable}
      className="rounded-[10px] overflow-hidden"
    />
    {editable && <ProfileImageButton key={address} imageRole="avatar" className="absolute -bottom-2 -right-2 h-9 w-9 md:h-11 md:w-11" />}
  </div>
);

/** Blocks 1-4 as one card: band (with back + share/more over it) -> identity -> counts. */
const ProfileHeaderCard = ({
  address,
  displayName,
  handle,
  isVerified,
  verifiedUsername,
  bio,
  site,
  ownProfile,
  followersCount,
  followingCount,
  countsStatus,
  postsCount,
  onBack,
  onEdit,
  onEditBio,
  onTip,
  onPostsClick,
  errorSlotRef,
}: ProfileHeaderCardProps) => {
  const { t } = useTranslation('common');

  return (
    <section
      data-testid="profile-header-card"
      className="hero-poster"
      data-scene={profileScene(address)}
    >
      {/* Cover band with the back button (left) and share / more (right) over it. */}
      <div className="relative">
        <ProfileBand address={address} className="hero-cover" />
        <div className="hero-toolbar">
          <button
            type="button"
            onClick={onBack}
            data-testid="profile-back-button"
            className="hero-back"
          >
            <ArrowLeft className="h-4 w-4" />
            {t('labels.back')}
          </button>
          <div className="flex items-center gap-2">
            {ownProfile && <ProfileImageButton key={address} imageRole="cover" className="h-9 w-9 border border-white/20 bg-black/50 text-white" />}
            <ProfileCoverActions address={address} />
          </div>
        </div>
      </div>

      <div className="hero-summary">
        <div className="hero-intro">
          <Avatar address={address} size={72} className="hero-avatar--small" editable={ownProfile} />
          <Avatar address={address} size={104} className="hero-avatar--large" editable={ownProfile} />
          <ProfileIdentity
            poster
            address={address}
            displayName={displayName}
            handle={handle}
            isVerified={isVerified}
            verifiedUsername={verifiedUsername}
            bio={bio}
            site={site}
            ownProfile={ownProfile}
            onEditBio={onEditBio}
          />
          <ProfileActionBar
            address={address}
            ownProfile={ownProfile}
            onEdit={onEdit}
            onTip={onTip}
            errorSlotRef={errorSlotRef}
          />
        </div>
        <div className="hero-stats">
          <ProfileSocialStats
            address={address}
            followersCount={followersCount}
            followingCount={followingCount}
            countsStatus={countsStatus}
            postsCount={postsCount}
            onPostsClick={onPostsClick}
            className="min-w-0 flex-wrap"
          />
          <ProfileFirstActivity address={address} />
        </div>
        {ownProfile && <div className="mt-3 empty:hidden"><ProfileImageStatus /></div>}
        {/* Follow / unfollow errors render full width here, under the header. */}
        <div ref={errorSlotRef as RefObject<HTMLDivElement>} className="mt-3 empty:mt-0" />
      </div>
    </section>
  );
};

export default ProfileHeaderCard;
