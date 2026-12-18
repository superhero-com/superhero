import { useAtom } from 'jotai';
import { useCallback } from 'react';
import { openedModalsAtom, ModalItem } from '../atoms/modalAtoms';

let lastModalKey = 0;

export const useModal = () => {
  const [openedModals, setOpenedModals] = useAtom(openedModalsAtom);

  const openModal = useCallback((modal: Omit<ModalItem, 'key'>) => {
    lastModalKey += 1;
    const key = lastModalKey;
    setOpenedModals((prev) => [...prev, { ...modal, key }]);
    return key;
  }, [setOpenedModals]);

  const closeModal = useCallback((key: number) => {
    setOpenedModals((prev) => prev.filter((modal) => modal.key !== key));
  }, [setOpenedModals]);

  const closeAllModals = useCallback(() => {
    openedModals.forEach((modal) => {
      closeModal(modal.key);
    });
  }, [openedModals, closeModal]);

  return {
    // State
    openedModals,

    // Actions
    openModal,
    closeModal,
    closeAllModals,
  };
};
