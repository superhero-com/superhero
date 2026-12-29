import { useTranslation } from 'react-i18next';
import {
  AlarmClock, CalendarCheck, CheckCircle2, CircleAlert, Clock3, ExternalLink, LoaderCircle, ScanEye,
} from 'lucide-react';
import { Feed, Paper, Reel } from '@/components/layout/app-header/InkIcons';
import type { Phase } from './time';
import type { CalendarContent } from './types';

const PHASE_ICONS = {
  scheduled: Clock3,
  paying: LoaderCircle,
  automatic: CalendarCheck,
  ready: AlarmClock,
  missed: CircleAlert,
  sending: LoaderCircle,
  review: ScanEye,
  opened: ExternalLink,
  published: CheckCircle2,
};
export const KIND_ICONS = { post: Feed, article: Paper, reel: Reel };

export const PhaseLabel = ({ phase, late }: { phase: Phase; late?: boolean }) => {
  const { t } = useTranslation('calendar');
  const Icon = PHASE_ICONS[phase];
  return (
    <span className={`cal-phase cal-phase--${phase}`}>
      <Icon size={14} aria-hidden="true" />
      {t(`phase_${phase}`)}
      {late && ` · ${t('late')}`}
    </span>
  );
};

/** The title of an item, or the first line of a post. */
export const headingOf = (content: CalendarContent) => (
  content.kind === 'post' ? content.text.trim().split('\n')[0] : content.title
);
