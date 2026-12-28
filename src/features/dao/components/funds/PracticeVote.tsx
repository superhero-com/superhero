import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { FlaskConical, RotateCcw } from 'lucide-react';
import { VoteMeters } from '../VoteStatus';
import { voteTally } from '../../utils/voteRules';
import './funds.css';

// Local teaching example. No identifiers, wallet or transaction handlers.
export const PracticeVote = ({ music = false }: { music?: boolean }) => {
  const { t } = useTranslation('common');
  const [choice, setChoice] = useState<boolean>();
  const result = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (choice !== undefined) result.current?.scrollIntoView?.({ block: 'nearest' });
  }, [choice]);
  const tally = voteTally({
    vote_state: new Map([[true, choice === true ? 6n : 5n], [false, choice === false ? 5n : 4n]]),
  }, 100n);
  return (
    <section className="fund-demo" aria-label={t('funds.practice')}>
      <div className="fund-demo-title">
        <img alt="" loading="lazy" src={`/manifesto/${music ? 'concert' : 'garden'}.webp`} />
        <div>
          <span>
            <FlaskConical size={15} aria-hidden />
            {t('funds.practice')}
          </span>
          <h3>{t(music ? 'funds.practiceMusic' : 'funds.practiceMeet')}</h3>
        </div>
      </div>
      <div className="fund-demo-body">
        <p className="fund-demo-note">{t('funds.simulation')}</p>
        <p>{t('funds.practiceText')}</p>
        <div className="fund-demo-buttons">
          {[true, false].map((value) => (
            <button
              key={String(value)}
              type="button"
              aria-pressed={choice === value}
              onClick={() => setChoice(value)}
            >
              {t(value ? 'funds.tryYes' : 'funds.tryNo')}
            </button>
          ))}
          <button type="button" aria-label={t('funds.reset')} disabled={choice === undefined} onClick={() => setChoice(undefined)}>
            <RotateCcw size={16} aria-hidden="true" />
          </button>
        </div>
        <div aria-live="polite">
          {choice !== undefined && (
            <>
              <VoteMeters status="open" tally={tally} />
              <p ref={result} className="fund-demo-result">{t(tally.meetsRules ? 'funds.wouldPass' : 'funds.wouldFail')}</p>
            </>
          )}
        </div>
      </div>
    </section>
  );
};
