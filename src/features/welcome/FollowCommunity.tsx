import { useAtom } from 'jotai';
import { useTranslation } from 'react-i18next';
import { Check, Plus } from 'lucide-react';
import { interestsAtom, topicName } from './visit';
import './follow-community.css';

export const FollowCommunity = ({ name, compact = false }: { name: string; compact?: boolean }) => {
  const [interests, setInterests] = useAtom(interestsAtom);
  const { t } = useTranslation('common', { keyPrefix: 'personal' });
  const tag = topicName(name);
  if (!tag) return null;
  const following = interests.includes(tag);
  const Icon = following ? Check : Plus;
  const label = t(following ? 'remove' : 'add', { tag });
  return (
    <button
      className={compact ? 'sh-follow sh-follow--icon' : 'sh-follow'}
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={following}
      onClick={() => setInterests((current) => (current.includes(tag)
        ? current.filter((item) => item !== tag)
        : [tag, ...current]))}
    >
      <Icon size={compact ? 15 : 17} aria-hidden="true" strokeWidth={2.6} />
      {!compact && t(following ? 'following' : 'follow')}
    </button>
  );
};
