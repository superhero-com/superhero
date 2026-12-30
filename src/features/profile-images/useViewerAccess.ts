import { createContext, useContext } from 'react';

interface Access {
  showNsfw: boolean;
  error: boolean;
  toggle: () => void;
  openSettings?: () => void;
}

export const Viewer = createContext<Access>({ showNsfw: false, error: false, toggle: () => {} });
export const useViewerAccess = () => useContext(Viewer);
