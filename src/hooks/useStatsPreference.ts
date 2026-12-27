import { useAtom } from 'jotai';
import { atomWithStorage } from 'jotai/utils';
import { safeLocalJSONStorage } from '@/utils/jotaiSafeLocalStorage';

// Controls access to public activity reports on this device, independent of telemetry.
const statsPreference = atomWithStorage('superhero.show-stats.v1', false, safeLocalJSONStorage, { getOnInit: true });

export function useStatsPreference() {
  const [enabled, setEnabled] = useAtom(statsPreference);
  return [enabled === true, setEnabled] as const;
}
