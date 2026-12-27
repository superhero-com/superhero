import { memo } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Clock3, Flame, SquarePen, Users, X,
} from 'lucide-react';
import { cn } from '@/lib/utils';

interface SortControlsProps {
  sortBy: string;
  onSortChange: (sortBy: string) => void;
  editorOpen: boolean;
  onToggleEditor: () => void;
  popularFeedEnabled?: boolean;
  showFollowing?: boolean;
}

const SortControls = memo(({
  sortBy, onSortChange, editorOpen, onToggleEditor, popularFeedEnabled = true,
  showFollowing = false,
}: SortControlsProps) => {
  const { t } = useTranslation('social');
  const choices = [
    ...(popularFeedEnabled ? [{ value: 'hot', icon: Flame, label: t('sortControls.popular') }] : []),
    { value: 'latest', icon: Clock3, label: t('sortControls.latest') },
    ...(showFollowing ? [{ value: 'following', icon: Users, label: t('sortControls.following') }] : []),
  ];
  const editorLabel = t(editorOpen ? 'home.closeEditor' : 'home.newPost');

  return (
    <div className="feed-tools">
      {choices.length === 1 ? (
        <h2 className="feed-tools__tab">{t('sortControls.latestFeed')}</h2>
      ) : (
        <div className="feed-tools__choices" role="group" aria-label={t('sortControls.feedSortOptions')}>
          {choices.map(({ value, label, icon: Icon }) => (
            <button
              type="button"
              key={value}
              onClick={() => onSortChange(value)}
              aria-pressed={sortBy === value}
              className="feed-tools__tab"
            >
              <Icon size={19} strokeWidth={2.4} aria-hidden="true" />
              <span>{label}</span>
            </button>
          ))}
        </div>
      )}
      <button
        type="button"
        onClick={onToggleEditor}
        aria-label={editorLabel}
        aria-expanded={editorOpen}
        aria-controls="feed-composer"
        className={cn('feed-tools__compose', showFollowing && 'feed-tools__compose--compact')}
      >
        {editorOpen ? <X size={16} aria-hidden="true" /> : <SquarePen size={16} aria-hidden="true" />}
        <span>{editorLabel}</span>
      </button>
    </div>
  );
});

SortControls.displayName = 'SortControls';

export default SortControls;
