/* Netlify Edge Function: Inject SEO head tags for key routes */

type Meta = {
  title: string;
  description?: string;
  canonical?: string;
  ogImage?: string;
  jsonLd?: Record<string, unknown> | Record<string, unknown>[];
  ogType?: string;
};

const apiBase = () => Netlify.env.get('SUPERHERO_API_URL') || Netlify.env.get('VITE_SUPERHERO_API_URL') || 'https://api.superhero.com';

function truncate(s: string, n: number): string {
  const str = (s || '').trim();
  if (str.length <= n) return str;
  return `${str.slice(0, Math.max(0, n - 1))}…`;
}

// Strip a token-tag display envelope (`#SYMBOL{mode=advanced}` -> `#SYMBOL`) so it never
// lands in a meta description, snippet, or link preview. Kept in sync with the client
// grammar in src/utils/tokenTagEnvelope.ts (this edge runtime is a standalone copy — same
// reason truncate/absolutize are duplicated here rather than imported). The payload class
// admits internal whitespace (`{change = 0}`), so a spaced envelope is stripped too.
export function stripTokenTagEnvelopes(s: string): string {
  return (s || '').replace(/(#[\p{L}\p{N}-]{1,50})\{[^{}\r\n]{0,64}\}/gu, '$1');
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"]/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;',
  } as Record<string, string>)[c]);
}

function escapeAttr(s: string): string {
  return escapeHtml(s).replace(/'/g, '&#39;');
}

// Safe-for-`<script type="application/ld+json">` JSON serializer.
// `JSON.stringify` does not escape `<`, `>`, or `/`, so a post/bio/token field containing
// `</script><script>alert(1)</script>` would close the JSON-LD script element early and let
// the attacker-controlled remainder execute as a new, unrestricted <script> -- a stored XSS.
// HTML entities (`&lt;`) do NOT help here: the browser's HTML tokenizer scans raw script text
// for the literal `</script` byte sequence *before* any entity decoding happens, so `&lt;`
// would render as a literal `&lt;` string inside the JSON payload -- breaking valid-JSON
// round-tripping while doing nothing to stop the breakout. Instead we substitute JSON/JS
// `\uXXXX` escapes, which `JSON.parse` decodes back to the original character but which the
// HTML parser never recognizes as tag syntax. We also escape the LINE SEPARATOR (U+2028) and
// PARAGRAPH SEPARATOR (U+2029): valid in JSON strings but treated as line terminators by some
// JS parsers, which can break `eval`/script contexts consuming this payload as JavaScript.
//
// The backslash and the two separator code points below are built via `String.fromCharCode`
// rather than written as `\`-escape syntax in a string/regex literal: a JS unicode escape
// like that is resolved by the parser *at parse time* back into the very character it names,
// so naively "replacing with an escape sequence" written that way would silently be a no-op
// (replacing the character with itself). `fromCharCode` sidesteps that ambiguity entirely.
// A bare U+2028/U+2029 also cannot appear unescaped inside a `/regex/` literal at all (it is
// a LineTerminator per the ECMAScript grammar), so those two are matched via `new RegExp(...)`
// built from `fromCharCode` rather than a `/.../ ` literal.
const BACKSLASH = String.fromCharCode(0x5c);
const LINE_SEPARATOR_RE = new RegExp(String.fromCharCode(0x2028), 'g');
const PARAGRAPH_SEPARATOR_RE = new RegExp(String.fromCharCode(0x2029), 'g');

export function jsonLdSafe(schema: Record<string, unknown>): string {
  return JSON.stringify(schema)
    .replace(/</g, `${BACKSLASH}u003C`)
    .replace(/>/g, `${BACKSLASH}u003E`)
    .replace(/\//g, `${BACKSLASH}u002F`)
    .replace(LINE_SEPARATOR_RE, `${BACKSLASH}u2028`)
    .replace(PARAGRAPH_SEPARATOR_RE, `${BACKSLASH}u2029`);
}

function absolutize(value?: string, origin?: string): string | undefined {
  if (typeof value !== 'string' || !value) return undefined;
  try {
    const image = /^ipfs:superhero:images:(bafy[a-z2-7]{55})(-preview)?$/.exec(value);
    if (image) {
      const configured = Netlify.env.get('PROFILE_MEDIA_PUBLIC_URL') || Netlify.env.get('VITE_PROFILE_MEDIA_PUBLIC_URL');
      const api = new URL(Netlify.env.get('VITE_PROFILE_MEDIA_API_URL') || apiBase(), origin);
      const base = configured ? new URL(configured, origin) : new URL('/profile-images', api);
      if (!['http:', 'https:'].includes(base.protocol) || base.search || base.hash || base.username || base.password) return undefined;
      return `${base.href.replace(/\/$/, '')}/images/${image[1]}/${image[2] ? 'thumb' : 'image'}.webp`;
    }
    const url = new URL(value, origin);
    return ['http:', 'https:'].includes(url.protocol) ? url.href : undefined;
  } catch { return undefined; }
}

async function fetchPostBySegment(baseApi: string, seg: string): Promise<any | null> {
  const url = `${baseApi}/api/posts/${encodeURIComponent(seg)}`;
  const r = await fetch(url, { headers: { accept: 'application/json' } });
  if (r.ok) return r.json();
  return null;
}

export function injectHead(html: string, meta: Meta, origin: string): string {
  const parts: string[] = [];
  parts.push(`<title>${escapeHtml(meta.title)}</title>`);
  if (meta.description) parts.push(`<meta name="description" content="${escapeHtml(meta.description)}">`);
  if (meta.canonical) parts.push(`<link rel="canonical" href="${escapeAttr(meta.canonical)}">`);
  parts.push('<meta property="og:site_name" content="Superhero">');
  parts.push(`<meta property="og:type" content="${escapeAttr(meta.ogType || 'website')}">`);
  parts.push(`<meta property="og:title" content="${escapeAttr(meta.title)}">`);
  if (meta.description) parts.push(`<meta property="og:description" content="${escapeAttr(meta.description)}">`);
  if (meta.canonical) parts.push(`<meta property="og:url" content="${escapeAttr(meta.canonical)}">`);
  parts.push(
    `<meta property="og:image" content="${escapeAttr(
      absolutize(meta.ogImage, origin) || `${origin}/og-default.png`,
    )}">`,
  );
  parts.push('<meta property="og:image:width" content="1200">');
  parts.push('<meta property="og:image:height" content="630">');
  parts.push(`<meta name="twitter:card" content="${meta.ogImage ? 'summary_large_image' : 'summary'}">`);
  parts.push(`<meta name="twitter:title" content="${escapeAttr(meta.title)}">`);
  if (meta.description) parts.push(`<meta name="twitter:description" content="${escapeAttr(meta.description)}">`);
  parts.push(
    `<meta name="twitter:image" content="${escapeAttr(
      absolutize(meta.ogImage, origin) || `${origin}/og-default.png`,
    )}">`,
  );
  let jsonLdArray: Record<string, unknown>[] = [];
  if (Array.isArray(meta.jsonLd)) {
    jsonLdArray = meta.jsonLd;
  } else if (meta.jsonLd) {
    jsonLdArray = [meta.jsonLd];
  }
  jsonLdArray.forEach((schema) => {
    parts.push(`<script type="application/ld+json">${jsonLdSafe(schema)}</script>`);
  });

  const injection = parts.join('\n');
  const idx = html.indexOf('</head>');
  if (idx === -1) return html;
  return `${html.slice(0, idx)}\n${injection}\n${html.slice(idx)}`;
}

async function buildMeta(pathname: string, fullUrl: URL): Promise<Meta> {
  if (pathname === '/home') {
    return {
      title: 'The human revolution – Superhero',
      description: 'Superhero is a social network you can help run. Publish on-chain, tip creators directly and vote on what your community funds.',
      canonical: `${fullUrl.origin}/home`,
      ogImage: `${fullUrl.origin}/manifesto/cover.webp`,
    };
  }
  if (pathname === '/welcome') {
    return {
      title: 'Welcome to Superhero',
      description: 'Pick your topics or try a practice story. Learn how to share a post, tip a creator and vote on community projects without a wallet.',
      canonical: `${fullUrl.origin}/welcome`,
      ogImage: `${fullUrl.origin}/manifesto/start/hero.webp`,
    };
  }
  // Root
  if (pathname === '/' || pathname === '') {
    const rootDescription = [
      'Read posts by hashtag, follow creators and send tips in AE.',
      'Explore and trade community tokens on Superhero.',
    ].join(' ');
    return {
      title: 'Superhero – Posts, creators and community tokens',
      description: rootDescription,
      canonical: `${fullUrl.origin}/`,
      ogImage: `${fullUrl.origin}/og-default.png`,
      jsonLd: {
        '@context': 'https://schema.org',
        '@type': 'WebSite',
        name: 'Superhero',
        url: fullUrl.origin,
      },
    };
  }

  // Trends page
  if (pathname === '/trends' || pathname === '/trends/tokens') {
    const trendsDescription = [
      'Find your community by hashtag.',
      'Read posts, join the chat and see which projects token holders can fund.',
    ].join(' ');
    return {
      title: 'Discover communities – Superhero',
      description: trendsDescription,
      canonical: `${fullUrl.origin}/trends/tokens`,
      ogImage: `${fullUrl.origin}/og-default.png`,
      jsonLd: {
        '@context': 'https://schema.org',
        '@type': 'WebSite',
        name: 'Superhero',
        url: `${fullUrl.origin}/trends/tokens`,
      },
    };
  }

  // Post detail: /post/:segment (slug or id)
  const postMatch = pathname.match(/^\/post\/([^/]+)/);
  if (postMatch) {
    const segment = postMatch[1];
    const baseApi = apiBase().replace(/\/$/, '');
    try {
      // Try direct by segment (works for slug or id)
      let data: any | null = await fetchPostBySegment(baseApi, segment);
      // If not found and bare numeric id, try with _v3
      if (!data && /^\d+$/.test(segment)) {
        data = await fetchPostBySegment(baseApi, `${segment}_v3`);
      }
      // If still not found, try search by slug/content and refetch by id
      if (!data) {
        const searchUrl = `${baseApi}/api/posts?search=${encodeURIComponent(segment)}&limit=1&page=1`;
        const sr = await fetch(searchUrl, { headers: { accept: 'application/json' } });
        if (sr.ok) {
          const sdata: any = await sr.json();
          const first = Array.isArray(sdata?.items) ? sdata.items[0] : null;
          if (first?.id) {
            data = await fetchPostBySegment(baseApi, String(first.id));
          }
        }
      }
      if (data) {
        const raw: string = stripTokenTagEnvelopes((data?.content || '').toString());
        const content: string = raw.replace(/\s+/g, ' ').trim();
        const media: string[] = Array.isArray(data?.media) ? data.media : [];
        const images = media.map((value) => absolutize(value, fullUrl.origin)).filter(Boolean);
        return {
          title: `${truncate(content, 80) || 'Post'} – Superhero`,
          description: truncate(content, 200) || 'View post on Superhero, the crypto social network.',
          canonical: `${fullUrl.origin}/post/${data?.slug || segment}`,
          ogImage: images[0],
          ogType: 'article',
          jsonLd: {
            '@context': 'https://schema.org',
            '@type': 'SocialMediaPosting',
            headline: truncate(content, 120) || 'Post',
            datePublished: data?.created_at,
            dateModified: data?.updated_at || data?.created_at,
            author: { '@type': 'Person', name: data?.sender_address, identifier: data?.sender_address },
            image: images,
            interactionStatistic: [
              {
                '@type': 'InteractionCounter',
                interactionType: 'CommentAction',
                userInteractionCount: data?.total_comments || 0,
              },
            ],
          },
        };
      }
    } catch {
      // Fall through to shared fallback below
    }
    return {
      title: 'Post – Superhero',
      canonical: `${fullUrl.origin}/post/${segment}`,
      ogType: 'article',
    };
  }

  // User profile: /users/:address
  const userMatch = pathname.match(/^\/users\/([^/]+)/);
  if (userMatch) {
    const address = userMatch[1];
    const apiUrl = `${apiBase().replace(/\/$/, '')}/api/accounts/${encodeURIComponent(address)}`;
    try {
      const r = await fetch(apiUrl, { headers: { accept: 'application/json' } });
      if (r.ok) {
        const data: any = await r.json();
        const display = (data?.chain_name || address) as string;
        const bio = (data?.bio || '').toString();
        return {
          title: `${display} – Profile – Superhero`,
          description: bio ? truncate(bio, 200) : 'View profile on Superhero, the crypto social network.',
          canonical: `${fullUrl.origin}/users/${address}`,
          ogImage: `${fullUrl.origin}/og-default.png`,
          ogType: 'profile',
          jsonLd: {
            '@context': 'https://schema.org',
            '@type': 'Person',
            name: display,
            identifier: address,
            description: bio || undefined,
            image: `${fullUrl.origin}/og-default.png`,
          },
        };
      }
    } catch {
      // Fall through to shared fallback below
    }
    return {
      title: `${address} – Profile – Superhero`,
      canonical: `${fullUrl.origin}/users/${address}`,
      ogImage: `${fullUrl.origin}/og-default.png`,
      ogType: 'profile',
    };
  }

  // Token details: /trends/tokens/:tokenName
  const tokenMatch = pathname.match(/^\/trends\/tokens\/([^/]+)/);
  if (tokenMatch) {
    const tokenName = tokenMatch[1];
    const address = tokenName.toUpperCase();
    const apiUrl = `${apiBase().replace(/\/$/, '')}/api/tokens/${encodeURIComponent(address)}`;
    try {
      const r = await fetch(apiUrl, { headers: { accept: 'application/json' } });
      if (r.ok) {
        const data: any = await r.json();
        const symbol = data?.symbol || data?.name || address;
        const desc = data?.metaInfo?.description || `Read #${symbol} posts, join the chat, explore the community treasury, vote and trade.`;
        const rawTokenImg = data?.logo_url || data?.image_url || data?.logo;
        const tokenImg = absolutize(
          rawTokenImg as string | undefined,
          fullUrl.origin,
        );
        return {
          title: `#${symbol} community – Superhero`,
          description: truncate(desc, 200),
          canonical: `${fullUrl.origin}/trends/tokens/${tokenName}`,
          ogImage: tokenImg || `${fullUrl.origin}/og-default.png`,
          jsonLd: {
            '@context': 'https://schema.org',
            '@type': 'CryptoCurrency',
            name: data?.name || data?.symbol,
            symbol: data?.symbol,
            identifier: data?.address || data?.sale_address,
            image: tokenImg,
          },
        };
      }
    } catch {
      // Fall through to shared fallback below
    }
    return {
      title: `#${address} community – Superhero`,
      canonical: `${fullUrl.origin}/trends/tokens/${tokenName}`,
      ogImage: `${fullUrl.origin}/og-default.png`,
    };
  }

  // Default: pass-through title with canonical
  return {
    title: 'Superhero',
    canonical: `${fullUrl.origin}${pathname}`,
  };
}

export default async (request: Request, context: any) => {
  try {
    const url = new URL(request.url);
    const { pathname } = url;

    const res = await context.next();
    // Only inject into HTML documents
    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('text/html')) return res;

    const html = await res.text();

    const meta = await buildMeta(pathname, url);
    const injected = injectHead(html, meta, url.origin);

    const newHeaders = new Headers(res.headers);
    newHeaders.set('content-length', String(new TextEncoder().encode(injected).length));
    return new Response(injected, { status: res.status, headers: newHeaders });
  } catch {
    // On any error, continue with the original response
    return context.next();
  }
};
