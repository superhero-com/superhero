import { memo } from 'react';
import { useTranslation } from 'react-i18next';
import { IconClose } from '@/icons';
import { ArticlePreviewSmall, ArticlePreviewSmallSkeleton } from './ArticlePreviewSmall';
import { useArticleSummary } from './use-article';

/**
 * Small article card for a post or draft that links an article. Renders nothing
 * when the article can't be loaded: the link stays readable in the post text.
 */
type Props = { articleId: string; onDismiss?: () => void };

export const ArticlePostPreview = memo(({ articleId, onDismiss }: Props) => {
  const { t } = useTranslation('social');
  const { data, isLoading } = useArticleSummary(articleId);
  if (!isLoading && !data) return null;
  return (
    <div className="article-post-preview">
      {data ? <ArticlePreviewSmall article={data} /> : <ArticlePreviewSmallSkeleton />}
      {onDismiss && (
        <button
          type="button"
          className="article-post-preview__dismiss"
          onClick={(event) => { event.preventDefault(); event.stopPropagation(); onDismiss(); }}
          aria-label={t('dismissPreview')}
        >
          <IconClose aria-hidden="true" />
        </button>
      )}
    </div>
  );
});

ArticlePostPreview.displayName = 'ArticlePostPreview';
