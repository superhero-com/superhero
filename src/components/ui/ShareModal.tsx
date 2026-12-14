import React from 'react';
import { useTranslation } from 'react-i18next';
import { cn } from '../../lib/utils';
import { trackLinkOpen } from '../../lib/journey';
import CopyText from './CopyText';
import { Button } from './button';

function openShare(url: string) {
  trackLinkOpen(url);
  window.open(url);
}

interface ShareModalProps {
  isOpen: boolean;
  onClose: () => void;
  shareUrl: string;
  title?: string;
}

const ShareModal = ({
  isOpen,
  onClose,
  shareUrl,
  title,
}: ShareModalProps) => {
  const { t } = useTranslation();
  if (!isOpen) return null;

  const resolvedTitle = title ?? t('common.modals.share.title');

  return (
    <div className="fixed inset-0 bg-black/50 backdrop-blur-sm flex items-center justify-center z-50 p-4">
      <button
        type="button"
        className="absolute inset-0 cursor-default"
        aria-label={t('common.modals.share.closeModal')}
        onClick={onClose}
      />
      <div className={cn(
        'bg-white/[0.02] border border-white/10 backdrop-blur-[20px] rounded-[24px] shadow-[0_4px_20px_rgba(0,0,0,0.1)]',
        'w-full max-w-md mx-auto',
        'transform transition-all duration-300 ease-out',
        isOpen ? 'scale-100 opacity-100' : 'scale-95 opacity-0',
      )}
      >
        {/* Header */}
        <div className="p-6 pb-4">
          <div className="flex items-center justify-between">
            <h2 className="text-xl font-bold text-white bg-gradient-to-r from-[#ff6b6b] to-[#4ecdc4] bg-clip-text text-transparent">
              {resolvedTitle}
            </h2>
            <button
              type="button"
              onClick={onClose}
              className="w-8 h-8 rounded-full bg-white/10 border border-white/20 text-white hover:bg-white/20 transition-colors flex items-center justify-center"
              aria-label={t('common.modals.share.closeModal')}
            >
              ×
            </button>
          </div>
        </div>

        {/* Content */}
        <div className="px-6 pb-4">
          <div className="mb-4">
            <div className="block text-sm font-medium text-white/60 mb-2">
              {t('common.modals.share.shareWithOthers')}
            </div>
            <CopyText
              value={shareUrl}
              className="w-full"
              bordered
            />
          </div>

          {/* Social sharing buttons */}
          <div className="mb-4">
            <div className="text-sm font-medium text-white/60 mb-3">
              {t('common.modals.share.shareOnSocialMedia')}
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => openShare(`https://twitter.com/intent/tweet?url=${encodeURIComponent(shareUrl)}&text=${encodeURIComponent(t('common.modals.share.checkOutToken'))}`)}
                className="flex-1 px-3 py-2 bg-[#1DA1F2]/20 border border-[#1DA1F2]/30 text-[#1DA1F2] rounded-lg hover:bg-[#1DA1F2]/30 transition-colors text-sm font-medium"
              >
                {t('common.modals.share.twitter')}
              </button>
              <button
                type="button"
                onClick={() => openShare(`https://t.me/share/url?url=${encodeURIComponent(shareUrl)}&text=${encodeURIComponent(t('common.modals.share.checkOutToken'))}`)}
                className="flex-1 px-3 py-2 bg-[#0088cc]/20 border border-[#0088cc]/30 text-[#0088cc] rounded-lg hover:bg-[#0088cc]/30 transition-colors text-sm font-medium"
              >
                {t('common.modals.share.telegram')}
              </button>
            </div>
          </div>
        </div>

        {/* Actions */}
        <div className="p-6 pt-0 flex justify-end">
          <Button
            onClick={onClose}
            variant="outline"
            className="px-6 py-2 rounded-xl border border-white/10 bg-white/10 text-white hover:bg-white/20 transition-colors"
          >
            {t('common.buttons.close')}
          </Button>
        </div>
      </div>
    </div>
  );
};

export default ShareModal;
