import { createContext, useContext } from 'react';
import type { ImageSession } from './api';

interface Access {
  session?: ImageSession;
  busy: boolean;
  error: boolean;
  toggle: () => void;
  verified: boolean;
  refresh: () => void;
  signOut?: () => void;
}

export const Viewer = createContext<Access>({
  verified: false, busy: false, error: false, toggle: () => {}, refresh: () => {},
});
export const useViewerAccess = () => useContext(Viewer);
