import Spinner from '@/components/Spinner';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import type { PostingBanner } from '../hooks/useEnablePosting';

interface PostingBannerCardProps {
  banner: PostingBanner;
  onLink?: () => void;
  onCheckAgain?: () => void;
}

/**
 * Renders a {@link PostingBanner} descriptor verbatim (the derivation lives in
 * `useEnablePosting`, not here). Shown in place of the composer when the user
 * can't post.
 */
export const PostingBannerCard = ({
  banner,
  onLink,
  onCheckAgain,
}: PostingBannerCardProps) => {
  const {
    icon: Icon, tone, text, action, gate,
  } = banner;
  return (
    <div className="chat-access">
      <div className="flex items-start gap-3">
        {tone === 'info' ? (
          <Spinner className="mt-0.5 h-5 w-5 shrink-0" />
        ) : (
          <Icon
            className={cn(
              'mt-0.5 h-5 w-5 shrink-0',
              tone === 'gate' ? 'text-primary' : 'text-muted-foreground',
            )}
            aria-hidden
          />
        )}
        <p className="text-sm text-foreground">{text}</p>
      </div>
      <div className="flex flex-wrap gap-2">
        {action === 'link' && (
          <Button className="chat-action" size="sm" onClick={onLink}>
            Link key to join
          </Button>
        )}
        {gate === 'provisioning' && (
          <Button size="sm" variant="outline" onClick={onCheckAgain}>
            Check again
          </Button>
        )}
      </div>
    </div>
  );
};
