import { useTranslation } from 'react-i18next';
import { shortAddress } from './AccountRow';
import type { useAccountSwitch } from './useAccountSwitch';

/** What a switch is waiting for, or why it stopped. */
export const SwitchStatus = ({
  accounts, pending, problem,
}: Pick<ReturnType<typeof useAccountSwitch>, 'accounts' | 'pending' | 'problem'>) => {
  const { t } = useTranslation('common');
  const waiting = accounts.some(({ address, kind }) => address === pending && kind !== 'device');
  return (
    <>
      <p role="status" className="account-sheet__status">{waiting && t('accounts.confirm')}</p>
      {problem && (
        <p role="alert" className="account-sheet__problem">
          {t(`accounts.problem.${problem.reason}`, { address: shortAddress(problem.address) })}
        </p>
      )}
    </>
  );
};
