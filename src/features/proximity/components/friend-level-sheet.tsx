import type { ReactNode } from 'react';
import { Check, Users } from 'lucide-react';

import { Dialog, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { cn } from '@/lib/utils';
import { formatAddress } from '@/utils/address';

import { FRIEND_LEVEL_LABEL, LEVEL_HINT } from '../labels';
import { type Level, LEVELS } from '../protocol';
import type { FriendRow } from '../view';
import { LevelRings } from './area-rings';
import { FriendAvatar, PLAIN_BUTTON } from './common';
import { SheetContent } from './sheet';

const CARD = 'divide-y divide-solid divide-border overflow-hidden rounded-2xl border border-border bg-muted/30';

const LevelOption = ({
  picture, label, hint, selected, disabled, onPress,
}: {
  picture: ReactNode;
  label: string;
  hint: string;
  selected: boolean;
  disabled: boolean;
  onPress: () => void;
}) => (
  <button
    type="button"
    onClick={onPress}
    disabled={disabled}
    // Not radios: arrow keys would pick a level, and close the sheet, on the way to another.
    aria-pressed={selected}
    className={cn(
      PLAIN_BUTTON,
      'flex w-full items-center gap-3 border-x-0 px-3.5 py-2.5 focus-visible:outline focus-visible:-outline-offset-2 focus-visible:outline-[#6d9bff]',
      selected ? 'bg-[#1161FE]/20' : 'hover:bg-muted/50',
      disabled && 'opacity-50',
    )}
  >
    {picture}
    <span className="min-w-0 flex-1">
      <span className="block text-[15px] font-medium text-foreground">{label}</span>
      <span className="block text-[13px] leading-[18px] text-muted-foreground">{hint}</span>
    </span>
    {selected && <Check size={20} className="shrink-0 text-blue-300" aria-hidden />}
  </button>
);

/**
 * What one friend sees of where we are: the default, which keeps following
 * later changes to it, or a level of their own, pictured as `LevelControl` does.
 */
export const FriendLevelSheet = ({
  friend, defaultLevel, disabled, onPick, onClose,
}: {
  friend: FriendRow | null;
  defaultLevel: Level;
  disabled: boolean;
  /** `null` puts the friend back on the default level. */
  onPick: (level: Level | null) => void;
  onClose: () => void;
}) => {
  const address = friend && formatAddress(friend.address, 6);
  return (
    <Dialog
      open={friend !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      {friend && (
        <SheetContent {...(friend.name ? {} : { 'aria-describedby': undefined })}>
          {/* The same face as the friend's row; room at the end for the close button. */}
          <div className="flex items-center gap-3 pe-8">
            <FriendAvatar address={friend.address} size={44} />
            <div className="min-w-0 flex-1">
              <DialogTitle className="truncate leading-6">{friend.name ?? address}</DialogTitle>
              {friend.name && (
                <DialogDescription className="truncate text-xs">{address}</DialogDescription>
              )}
            </div>
          </div>
          <div role="group" aria-label="What this friend sees" className="flex flex-col gap-2.5">
            <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground" aria-hidden>
              What this friend sees
            </p>
            <div className={CARD}>
              <LevelOption
                picture={(
                  <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-muted/60 text-foreground" aria-hidden>
                    <Users size={19} />
                  </span>
                )}
                label="Same as everyone"
                hint={`Follows your default: ${FRIEND_LEVEL_LABEL[defaultLevel]}`}
                selected={friend.override === null}
                disabled={disabled}
                onPress={() => onPick(null)}
              />
            </div>
            <div className={CARD}>
              {LEVELS.map((level) => (
                <LevelOption
                  key={level}
                  picture={<LevelRings level={level} size={40} />}
                  label={FRIEND_LEVEL_LABEL[level]}
                  hint={LEVEL_HINT[level]}
                  selected={friend.override === level}
                  disabled={disabled}
                  onPress={() => onPick(level)}
                />
              ))}
            </div>
          </div>
        </SheetContent>
      )}
    </Dialog>
  );
};
