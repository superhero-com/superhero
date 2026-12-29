import { type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { Pencil } from 'lucide-react';
import { WalletButton } from '@/components/WalletButton';
import AeButton from '../../../components/AeButton';
import { useAeSdk } from '../../../hooks/useAeSdk';
import { useWalletConnect } from '../../../hooks/useWalletConnect';
import { useSocialGraphConfig } from '../../../hooks/useSocialGraph';
import { IconDiamond } from '../../../icons';
import { track } from '../../../lib/journey';
import ProfileSocialActions from './ProfileSocialActions';

interface ProfileActionBarProps {
  address: string;
  ownProfile: boolean;
  onEdit: () => void;
  onTip: () => void;
  errorSlotRef?: RefObject<HTMLElement | null>;
}

/** Block 4 — the primary action row: own vs viewer swaps its controls. Share and
 * the overflow menu live over the cover (ProfileCoverActions), not here. */
const ProfileActionBar = ({
  address, ownProfile, onEdit, onTip, errorSlotRef,
}: ProfileActionBarProps) => {
  const { t } = useTranslation('common');
  const { activeAccount } = useAeSdk();
  const { connectWallet, connectingWallet } = useWalletConnect();
  const { data: config } = useSocialGraphConfig();

  // The graph is configured on this backend but no wallet is connected: follow
  // becomes a connect prompt rather than an absence. When the graph is
  // unconfigured, follow stays silent (ProfileSocialActions renders nothing).
  const needsWallet = !ownProfile && !!config?.contract_address && !activeAccount;

  // This button connects without the onboarding modal, which records these steps elsewhere.
  const connectToFollow = async () => {
    track('wallet_connect_open');
    if (await connectWallet()) track('wallet_connected');
  };

  return (
    <div
      className="hero-actions"
      data-testid="profile-action-bar"
    >
      {ownProfile ? (
        <button
          type="button"
          onClick={onEdit}
          data-testid="profile-edit-button"
          className="hero-edit"
        >
          <Pencil size={16} aria-hidden />
          {t('account.editProfile')}
        </button>
      ) : (
        <>
          {needsWallet ? (
            <WalletButton
              disabled={connectingWallet}
              aria-busy={connectingWallet}
              onClick={connectToFollow}
              data-testid="profile-connect-to-follow"
            >
              {t('socialGraph.connectToFollow')}
            </WalletButton>
          ) : (
            <ProfileSocialActions targetAddress={address} errorSlotRef={errorSlotRef} />
          )}
          {/* Tipping also needs a connected wallet, so the connect prompt stands in for it. */}
          {!needsWallet && (
            <AeButton
              variant="ghost"
              size="sm"
              onClick={onTip}
              title={t('titles.sendATip')}
              data-testid="profile-tip-button"
              className="hero-tip"
            >
              <IconDiamond className="w-4 h-4" />
              {t('buttons.tip')}
            </AeButton>
          )}
        </>
      )}
    </div>
  );
};

export default ProfileActionBar;
