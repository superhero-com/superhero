import { useTranslation } from 'react-i18next';
import { CalendarClock, ChevronDown, Send } from 'lucide-react';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger,
} from '@/components/ui/ae-dropdown-menu';
import './publish-menu.css';

/** The arrow beside a publish button, with the choice to schedule instead. */
export const PublishMenu = ({
  nowLabel, disabled, onNow, onSchedule, className = '',
}: {
  nowLabel: string;
  disabled?: boolean;
  onNow: () => void;
  onSchedule: () => void;
  className?: string;
}) => {
  const { t, i18n } = useTranslation('common');
  return (
    <DropdownMenu dir={i18n.dir()}>
      <DropdownMenuTrigger asChild>
        <button type="button" className={`sh-split ${className}`} aria-label={t('schedule.options')} disabled={disabled}>
          <ChevronDown size={18} aria-hidden="true" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent className="sh-create-list" align="end" sideOffset={7} collisionPadding={10}>
        <DropdownMenuItem onSelect={onNow}>
          <Send size={18} aria-hidden="true" />
          {nowLabel}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={onSchedule}>
          <CalendarClock size={18} aria-hidden="true" />
          {t('schedule.schedule')}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
};
