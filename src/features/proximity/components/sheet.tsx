import type { ComponentProps } from 'react';

import { DialogContent } from '@/components/ui/dialog';

/** A dialog that is a bottom sheet on a phone, over the app's own bars, and a card elsewhere. */
export const SheetContent = (props: Omit<ComponentProps<typeof DialogContent>, 'className'>) => (
  <DialogContent
    {...props}
    overlayClassName="z-[1190]"
    className={'z-[1200] max-h-[90dvh] gap-5 overflow-y-auto rounded-t-3xl p-5 '
      + 'sm:max-w-md sm:rounded-3xl sm:p-6 '
      + 'max-sm:bottom-0 max-sm:top-auto max-sm:translate-y-0 max-sm:rounded-b-none '
      + 'max-sm:pb-[calc(env(safe-area-inset-bottom)+20px)] '
      + 'max-sm:data-[state=open]:slide-in-from-bottom max-sm:data-[state=closed]:slide-out-to-bottom'}
  />
);
