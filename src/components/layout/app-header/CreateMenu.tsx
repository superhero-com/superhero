import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { PenLine, Plus } from 'lucide-react';
import { TRENDING_ENABLED } from '@/config';
import { SHORTS_ENABLED } from '@/shorts-enabled';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger,
} from '@/components/ui/ae-dropdown-menu';
import {
  Chart, Paper, Reel, Tag, Vote,
} from './InkIcons';

const choices = [
  { key: 'post', icon: PenLine, path: '/?post=new' },
  { key: 'article', icon: Paper, path: '/articles/new' },
  ...(SHORTS_ENABLED ? [{ key: 'short', icon: Reel, path: '/shorts/studio/upload' }] : []),
  ...(TRENDING_ENABLED ? [
    { key: 'build', icon: Tag, path: '/trends/create' },
    { key: 'project', icon: Vote, path: '/trends/daos?create=1' },
  ] : []),
];

export const CreateMenu = ({ compact = false, children }: {
  compact?: boolean; children?: React.ReactNode;
}) => {
  const { t, i18n } = useTranslation('common');
  return (
    <DropdownMenu dir={i18n.dir()}>
      <DropdownMenuTrigger asChild>
        {children ?? (
          <button
            type="button"
            className={compact ? 'sh-make sh-make--small' : 'sh-make'}
            aria-label={t('comic.create')}
          >
            <Plus size={20} strokeWidth={3} aria-hidden="true" />
            {!compact && t('comic.create')}
          </button>
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent className="sh-create-list" sideOffset={7} collisionPadding={10} align="start">
        {choices.map(({ key, path, icon: Icon }) => (
          <DropdownMenuItem key={key} asChild>
            <Link to={path}>
              <Icon size={19} aria-hidden="true" />
              {t(`welcome.${key}`)}
            </Link>
          </DropdownMenuItem>
        ))}
        {SHORTS_ENABLED && (
          <DropdownMenuItem asChild>
            <Link className="sh-studio-link" to="/shorts/studio" aria-label={t('welcome.studio')}>
              <Chart size={20} aria-hidden />
              <span>
                {t('welcome.studio')}
                <small>{t('welcome.studioHint')}</small>
              </span>
            </Link>
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
};
