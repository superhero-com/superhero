import { CatalogImage } from '@/features/profile-images/CatalogImage';
import type { ComponentProps } from 'react';
import ReactMarkdown, { defaultUrlTransform } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { imageUrl, parseImageReference } from '@/features/profile-images/api';
import { safeHref } from '@/utils/safeHref';

const markdownComponents: ComponentProps<typeof ReactMarkdown>['components'] = {
  a: ({ href, children }) => {
    const safe = safeHref(href);
    if (!safe) return <span>{children}</span>;
    const external = /^https?:/i.test(safe);
    return (
      <a href={safe} {...(external ? { target: '_blank', rel: 'noopener noreferrer nofollow ugc' } : {})}>
        {children}
      </a>
    );
  },
  img: ({ src, alt }) => {
    // Article images are `ipfs:superhero:images:<cid>` references, served by the media host.
    const url = typeof src === 'string' && parseImageReference(src) ? imageUrl(src) : undefined;
    const safe = url && /^https?:/i.test(url) ? safeHref(url) : undefined;
    return safe ? <CatalogImage src={safe} alt={alt ?? ''} loading="lazy" decoding="async" /> : null;
  },
};

// Keep image references as they are; every other URL goes through the default filter.
const urlTransform = (url: string) => (parseImageReference(url) ? url : defaultUrlTransform(url));

/** Article Markdown: GFM, raw HTML dropped, http(s) links, images only from image references. */
export const ArticleMarkdown = ({ children }: { children: string }) => (
  <ReactMarkdown
    remarkPlugins={[remarkGfm]}
    components={markdownComponents}
    urlTransform={urlTransform}
    skipHtml
  >
    {children}
  </ReactMarkdown>
);
