import type { ComponentProps } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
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
    const safe = typeof src === 'string' && /^https:/i.test(src) ? safeHref(src) : undefined;
    return safe ? <img src={safe} alt={alt ?? ''} loading="lazy" decoding="async" /> : null;
  },
};

/** Article Markdown: GFM, raw HTML dropped, only http(s) links and https images. */
export const ArticleMarkdown = ({ children }: { children: string }) => (
  <ReactMarkdown remarkPlugins={[remarkGfm]} components={markdownComponents} skipHtml>
    {children}
  </ReactMarkdown>
);
