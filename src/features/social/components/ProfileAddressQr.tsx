import { lazy, Suspense } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { QrCode as QrIcon, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import AddressCopyChip from './AddressCopyChip';

const QrCode = lazy(() => import('@/components/QrCode'));

const ProfileAddressQr = ({ address, name }: { address: string; name: string }) => {
  const { t, i18n } = useTranslation('common');
  const label = t('account.showAddressQr');
  return (
    <Dialog.Root>
      <Dialog.Trigger type="button" className="profile-qr-trigger" title={label} aria-label={label}>
        <QrIcon size={17} aria-hidden />
        QR
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[2000] bg-black/80" />
        <Dialog.Content className="profile-qr" dir={i18n.dir()}>
          <Dialog.Close type="button" aria-label={t('buttons.close')}>
            <X size={20} aria-hidden />
          </Dialog.Close>
          <Dialog.Title>{t('account.addressQr')}</Dialog.Title>
          <Dialog.Description>
            <bdi>{name && name !== address ? name : 'æternity'}</bdi>
            {' · AE'}
          </Dialog.Description>
          <div className="profile-qr-symbol">
            <Suspense fallback={<span role="status">{t('dataTable.loading')}</span>}>
              <QrCode value={address} size={240} title={t('account.addressQr')} />
            </Suspense>
          </div>
          <AddressCopyChip address={address} />
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
};

export default ProfileAddressQr;
