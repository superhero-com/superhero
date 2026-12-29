import type { CSSProperties } from 'react';
import { useTranslation } from 'react-i18next';
import { useAeSdk, useWalletConnect, useModal } from '../hooks';
import { WalletButton } from './WalletButton';

type Props = {
  label?: string;
  block?: boolean;
  style?: CSSProperties;
  className?: string;
};

export const ConnectWalletButton = ({
  label, block, style, className = '',
}: Props) => {
  const { t } = useTranslation('common');
  const { activeAccount } = useAeSdk();
  const { connectingWallet } = useWalletConnect();
  const { openModal } = useModal();
  if (activeAccount) return null;

  return (
    <WalletButton
      onClick={() => openModal({ name: 'connect-wallet' })}
      disabled={connectingWallet}
      aria-busy={connectingWallet}
      className={`${block ? 'w-full' : ''} ${className}`}
      style={style}
    >
      {connectingWallet ? t('buttons.connecting') : label || t('buttons.connectWalletDex')}
    </WalletButton>
  );
};

export default ConnectWalletButton;
