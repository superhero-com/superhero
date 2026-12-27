import React, { forwardRef, useImperativeHandle, useRef } from 'react';
import { useIsMobile } from '@/hooks';
import PostForm from './PostForm';

interface CreatePostProps {
  onSuccess?: (postId?: string) => void;
  className?: string;
  onTextChange?: (text: string) => void;
  autoFocus?: boolean;
  compactMobile?: boolean;
  // Callback when a new post is created (for tab switching, etc.)
  onPostCreated?: (postId?: string) => void;
}

export interface CreatePostRef {
  focus: (opts?: { immediate?: boolean; preventScroll?: boolean; scroll?: 'none' | 'start' | 'center' }) => void;
}

const CreatePost = forwardRef<CreatePostRef, CreatePostProps>(
  ({
    onSuccess, className = '', onTextChange, autoFocus, onPostCreated, compactMobile,
  }, ref) => {
    const postFormRef = useRef<CreatePostRef>(null);
    const containerRef = useRef<HTMLDivElement | null>(null);
    const isMobileViewport = useIsMobile();

    useImperativeHandle(ref, () => ({
      focus: () => {
        const el = containerRef.current;
        if (!el) {
          try {
            postFormRef.current?.focus({ immediate: true, preventScroll: false, scroll: 'none' });
          } catch {
            // Ignore focus errors
          }
          return;
        }
        // Compute a target Y so composer lands just below top bar; avoid over-scrolling
        const rect = el.getBoundingClientRect();
        const currentY = window.scrollY || window.pageYOffset || 0;
        // tuned: mobile less scroll, desktop a bit further
        const headerOffset = isMobileViewport ? 74 : 80;
        const targetY = Math.max(0, currentY + rect.top - headerOffset);
        try {
          window.scrollTo({ top: targetY, behavior: 'smooth' });
        } catch {
          // Ignore scroll errors
        }

        if (!isMobileViewport) {
          // Desktop: don't let focus scroll again; keep position stable
          setTimeout(() => postFormRef.current?.focus({ immediate: true, preventScroll: true, scroll: 'none' }), 100);
        } else {
          // Mobile: focus immediately so the keyboard opens, after initial scroll request
          try {
            postFormRef.current?.focus({ immediate: true, preventScroll: false, scroll: 'none' });
          } catch {
            // Ignore focus errors
          }
        }
      },
    }));

    return (
      <div ref={containerRef}>
        <PostForm
          ref={postFormRef}
          isPost
          compactMobile={compactMobile}
          onSuccess={onSuccess}
          className={className}
          onTextChange={onTextChange}
          onPostCreated={onPostCreated}
          showMediaFeatures
          characterLimit={280}
          autoFocus={autoFocus}
        />
      </div>
    );
  },
);

CreatePost.displayName = 'CreatePost';

export default CreatePost;
