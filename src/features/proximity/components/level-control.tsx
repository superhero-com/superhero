import { useId } from 'react';

import { cn } from '@/lib/utils';

import { LEVEL_AREA, LEVEL_LABEL } from '../labels';
import { type Level, LEVELS } from '../protocol';
import { LevelRings } from './area-rings';

/** The default level as one segmented control, with a picture of how big the area is. */
export const LevelControl = ({
  labelledBy, level, disabled, onChange,
}: {
  labelledBy: string;
  level: Level;
  disabled: boolean;
  onChange: (level: Level) => void;
}) => {
  const id = useId();
  return (
    <>
      <div
        role="radiogroup"
        aria-labelledby={labelledBy}
        aria-describedby={`${id}-area`}
        className={cn('flex rounded-xl bg-muted/40 p-[3px]', disabled && 'opacity-50')}
      >
        {LEVELS.map((option) => (
          <label key={option} htmlFor={`${id}-${option}`} className="relative flex-auto cursor-pointer">
            {/* `aria-disabled`, not `disabled`: it would lose the focus while it saves. */}
            <input
              id={`${id}-${option}`}
              type="radio"
              name={id}
              value={option}
              checked={option === level}
              onChange={() => {
                if (!disabled) onChange(option);
              }}
              aria-disabled={disabled}
              className="peer sr-only"
            />
            <span className="block rounded-[9px] px-1.5 py-2.5 text-center text-[13px] font-medium text-muted-foreground transition-colors peer-checked:bg-white/10 peer-checked:text-foreground peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-[#6d9bff]">
              {LEVEL_LABEL[option]}
            </span>
          </label>
        ))}
      </div>
      <div className="flex items-center gap-3 pb-4 pt-3">
        <LevelRings level={level} />
        <p id={`${id}-area`} className="text-[13px] leading-[18px] text-muted-foreground">
          <strong className="font-medium text-foreground">{LEVEL_AREA[level].lead}</strong>
          {' '}
          {LEVEL_AREA[level].rest}
        </p>
      </div>
    </>
  );
};
