import { MapPin } from 'lucide-react';

import type { Level } from '../protocol';

// Inner ring = neighborhood, outer = country. The picture shows how big the
// shared area is; it is never a map and never marks a spot.
const RADIUS: Record<Exclude<Level, 'off'>, number> = { neighborhood: 6.5, city: 12, country: 18 };

/** Three rings, the one for `level` filled: how much of the world friends see. */
export const LevelRings = ({ level, size = 46 }: { level: Level; size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 40 40" className="shrink-0" fill="none" aria-hidden>
    {Object.values(RADIUS).map((r) => (
      <circle key={r} cx={20} cy={20} r={r} className="stroke-white/20" strokeWidth={1.3} />
    ))}
    {level !== 'off' && (
      <circle
        cx={20}
        cy={20}
        r={RADIUS[level]}
        fill="rgb(17 97 254 / 32%)"
        stroke="#6d9bff"
        strokeWidth={1.6}
      />
    )}
    <circle cx={20} cy={20} r={1.9} className="fill-foreground" />
  </svg>
);

/** Quiet rings around a pin, for the "nobody near yet" state. */
export const RadarRings = () => (
  <div className="relative grid h-[120px] w-[150px] place-items-center" aria-hidden>
    <svg viewBox="0 0 150 120" className="absolute inset-0" fill="none">
      <circle cx={75} cy={60} r={38} fill="rgb(52 211 153 / 4%)" />
      <circle cx={75} cy={60} r={20} fill="rgb(52 211 153 / 6%)" />
      {[20, 38, 56].map((r) => (
        <circle key={r} cx={75} cy={60} r={r} className="stroke-white/15" strokeWidth={1.3} />
      ))}
    </svg>
    <span className="grid h-8 w-8 place-items-center rounded-full bg-emerald-500/15 text-emerald-400">
      <MapPin size={16} />
    </span>
  </div>
);
