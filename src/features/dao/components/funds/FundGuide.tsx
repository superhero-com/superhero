import { useTranslation } from 'react-i18next';
import { DAO_VOTE_RULES } from '../../utils/voteRules';
import './funds.css';

const steps = [
  { key: 'grow', art: 'price' },
  { key: 'propose', art: 'writer' },
  { key: 'decide', art: 'ballot' },
];

export const FundGuide = ({ tag }: { tag: string }) => {
  const { t, i18n } = useTranslation('common');
  return (
    <ol className="fund-guide" aria-label={t('funds.how')}>
      {steps.map(({ key, art }, i) => (
        <li key={key}>
          <img alt="" src={`/manifesto/${art}.webp`} />
          <div>
            <h3>
              <span aria-hidden="true">{`0${i + 1}`}</span>
              {t(`funds.${key}`)}
            </h3>
            <p>
              {t(`funds.${key}Body`, {
                tag, fee: DAO_VOTE_RULES.createFeeAe.toLocaleString(i18n.language),
              })}
            </p>
          </div>
        </li>
      ))}
    </ol>
  );
};

export const FundFee = () => {
  const { t, i18n } = useTranslation('common');
  return (
    <div className="fund-fee">
      <strong>{t('funds.contribution', { fee: DAO_VOTE_RULES.createFeeAe.toLocaleString(i18n.language) })}</strong>
      <span>{t('funds.cost')}</span>
    </div>
  );
};
