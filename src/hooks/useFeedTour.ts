import { WELCOME_SEEN } from '@/features/welcome/visit';
import { safeLocalStringStorage } from '@/utils/jotaiSafeLocalStorage';
import { useAtom } from 'jotai';
import { atomWithStorage } from 'jotai/utils';

// Reuse the first intro's stored 1. An explicit 0 also lets members replay the tour.
const dismissed = atomWithStorage<0 | 1 | null>('superhero.feedIntro.dismissed', null, undefined, { getOnInit: true });

function stillDismissed() {
  try {
    return Date.parse(localStorage.getItem('hero_banner_dismissed_until') || '') > Date.now();
  } catch {
    return false;
  }
}

export function useFeedTour(connected = false) {
  const [choice, setChoice] = useAtom(dismissed);
  const visible = choice === 0 || (choice !== 1 && !connected
    && !safeLocalStringStorage.getItem(WELCOME_SEEN) && !stillDismissed());
  const setVisible = (value: boolean) => {
    try { setChoice(value ? 0 : 1); } catch { /* In-memory change still applies. */ }
  };
  return { visible, setVisible };
}
