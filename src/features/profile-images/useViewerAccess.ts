import { createContext, useContext } from 'react';
import type { ImageSession } from './api';

interface Access {
  session?: ImageSession;
  busy: boolean;
  error: boolean;
  toggle: () => void;
  openSettings?: () => void;
  signOut?: () => void;
}

export const Viewer = createContext<Access>({ busy: false, error: false, toggle: () => {} });
export const useViewerAccess = () => useContext(Viewer);
