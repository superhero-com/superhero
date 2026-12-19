import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';

interface VotesRetryProps {
  text: string;
  onRetry: () => void;
  retrying?: boolean;
}

const VotesRetry = ({ text, onRetry, retrying = false }: VotesRetryProps) => {
  const { t } = useTranslation('dao');
  return (
    <div className="dao-v-empty" role="alert">
      <p>{text}</p>
      <Button
        type="button"
        variant="outline"
        className="dao-v-btn ui-secondary"
        disabled={retrying}
        aria-busy={retrying}
        onClick={onRetry}
      >
        {t('voting.list.retry')}
      </Button>
    </div>
  );
};

export default VotesRetry;
