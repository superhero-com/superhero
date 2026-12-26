import { Settings, ShieldCheck } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { DropdownMenuItem } from '@/components/ui/ae-dropdown-menu';
import { useViewerAccess } from './useViewerAccess';

export const AccountSettingsItem = () => {
  const { t } = useTranslation('common');
  const { openSettings } = useViewerAccess();
  return (
    <DropdownMenuItem className="min-h-11 cursor-pointer gap-2" onSelect={openSettings}>
      <Settings className="size-4" aria-hidden="true" />
      {t('viewer.settings')}
    </DropdownMenuItem>
  );
};

export const AccountSettingsDialog = ({
  open, onOpenChange, verified,
}: { open: boolean; onOpenChange: (open: boolean) => void; verified: boolean }) => {
  const { t } = useTranslation('common');
  const {
    session, busy, error, toggle,
  } = useViewerAccess();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        overlayClassName="z-[1199]"
        className="z-[1200] w-[calc(100%-2rem)] max-w-[420px] gap-5 rounded-2xl border-white/10 bg-[#101318] p-5 text-white shadow-2xl sm:rounded-2xl sm:p-6"
      >
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2.5 text-xl font-semibold">
            <Settings className="size-5 text-slate-400" aria-hidden="true" />
            {t('viewer.settings')}
          </DialogTitle>
        </DialogHeader>
        <div className="border-t border-white/10 pt-4">
          <div className="flex items-center justify-between gap-4">
            <span id="nsfw-label" className="text-base font-medium">{t('viewer.show')}</span>
            {verified && (
              <button
                type="button"
                role="switch"
                aria-labelledby="nsfw-label"
                aria-describedby="nsfw-scope"
                aria-checked={!!session}
                disabled={busy}
                className="flex min-h-11 shrink-0 items-center rounded-full focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-400 disabled:opacity-60"
                onClick={toggle}
              >
                <span className={`flex h-6 w-11 rounded-full p-0.5 transition-colors ${session ? 'bg-blue-500' : 'bg-white/25'}`} aria-hidden="true">
                  <span className={`size-5 rounded-full bg-white shadow-sm motion-safe:transition-transform ${session ? 'translate-x-5 rtl:-translate-x-5' : ''}`} />
                </span>
              </button>
            )}
          </div>
          <DialogDescription className="mt-1 text-sm leading-relaxed text-slate-400">
            <span id="nsfw-scope">{t('viewer.scope')}</span>
          </DialogDescription>
          {!verified && (
            <button type="button" disabled={busy} className="mt-5 flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 text-sm font-semibold text-white hover:bg-blue-500 disabled:opacity-70" onClick={toggle}>
              <ShieldCheck className="size-4" aria-hidden="true" />
              {t(busy ? 'viewer.confirm' : 'viewer.verify')}
            </button>
          )}
          {error && <p role="alert" className="mt-3 text-sm text-rose-300">{t('viewer.failed')}</p>}
        </div>
      </DialogContent>
    </Dialog>
  );
};
