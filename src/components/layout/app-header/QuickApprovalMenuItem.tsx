import { Zap } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { DropdownMenuItem } from '@/components/ui/ae-dropdown-menu';
import { useQuickStatus } from '@/features/wallet/quick-approval';

export const QuickApprovalMenuItem = ({ address }: { address: string }) => {
  const { remaining, expiresAt, stop } = useQuickStatus(address);
  const { t, i18n } = useTranslation('common', { keyPrefix: 'quickApprovals' });
  if (remaining === null || expiresAt === null) return null;
  return (
    <DropdownMenuItem
      onSelect={stop}
      className="min-h-11 max-w-[260px] cursor-pointer gap-2 text-[#70efed] focus:bg-white/10 focus:text-white"
    >
      <Zap size={16} aria-hidden />
      <span className="min-w-0 break-words">
        <strong className="block">{t('title')}</strong>
        <span className="block text-xs text-[#c9c0db]">
          {t('remaining', {
            amount: remaining,
            time: new Date(expiresAt).toLocaleTimeString(i18n.language, { timeStyle: 'short' }),
          })}
        </span>
        <span className="underline">{t('stop')}</span>
      </span>
    </DropdownMenuItem>
  );
};
