/* Production SEO injector server for SPA */
const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { encodedAssets } = require('./lib/encoded-assets.cjs');
const { injectHead } = require('./lib/head.cjs');
const { createCspPolicy, CSP_REPORT_PATH } = require('./lib/csp.cjs');
const { decodedPath, isSubresourceRequest } = require('./lib/subresource.cjs');
const { buildFaqPageJsonLd } = require('./lib/faq-content.cjs');
const hubs = require('./lib/hubs.cjs');
const { createSitemapEngine } = require('./lib/sitemap.cjs');
const { stripTokenTagEnvelopes } = require('./lib/token-tag.cjs');
const { articleMeta, newestArticlePost } = require('./lib/article-meta.cjs');

const PORT = process.env.PORT || 80;
const DIST_DIR = path.resolve(__dirname, '..', 'dist');
const INDEX_HTML = path.join(DIST_DIR, 'index.html');
const APPLE_APP_SITE_ASSOCIATION = path.join(
  DIST_DIR,
  '.well-known',
  'apple-app-site-association',
);
const API_BASE = process.env.SUPERHERO_API_URL || process.env.VITE_SUPERHERO_API_URL || 'https://api.superhero.com';

// Load template once
let indexHtml = fs.readFileSync(INDEX_HTML, 'utf8');

// index.html's first-party inline <script> tags carry a checked-in
// `nonce="__CSP_NONCE__"` placeholder, but Vite strips a hand-authored nonce from the
// `<script type="module" src="...">` entry tag it emits (it only adds one via its own
// `build.html.cspNonce` option). Patch the placeholder onto that tag once at startup so the
// per-request `replaceAll('__CSP_NONCE__', nonce)` covers every script tag.
indexHtml = indexHtml.replace(
  /<script type="module"(?![^>]*\bnonce=)([^>]*)>/,
  '<script type="module" nonce="__CSP_NONCE__"$1>',
);

function envInject(html) {
  // Simple env subst for window.__SUPERCONFIG__ placeholders like $BACKEND_URL
  const keys = [
    'BACKEND_URL','SUPERHERO_API_URL','SUPERHERO_WS_URL','NODE_URL','WALLET_URL','MIDDLEWARE_URL','DEX_BACKEND_URL','MAINNET_DEX_BACKEND_URL','TESTNET_DEX_BACKEND_URL','CONTRACT_V3_ADDRESS','LANDING_ENABLED','WORDBAZAAR_ENABLED','POPULAR_FEED_ENABLED','JITSI_DOMAIN','GOVERNANCE_API_URL','GOVERNANCE_CONTRACT_ADDRESS','EXPLORER_URL','UNFINISHED_FEATURES','COMMIT_HASH','NOSTR_RELAY_URLS'
  ];
  let out = html;
  for (const k of keys) {
    const val = process.env[k] || '';
    out = out.replaceAll(`$${k}`, String(val));
  }
  // No special case for NOSTR_RELAY_URLS any more. The substitution above collapses
  // "unset" and "set to empty" to the same '', and the client now treats '' for every
  // key as "not configured" and falls back to the built-in default — the relay in
  // COMMON_CONFIG. This used to need a carve-out here because '' meant "chat off",
  // which is exactly how every deployment ended up dark: ssh_deploy.yaml passed an
  // unset input through as `-e NOSTR_RELAY_URLS=""`.
  return out;
}

function truncate(s, n){ const t=(s||'').trim(); return t.length<=n?t:t.slice(0,Math.max(0,n-1))+'…'; }

function absolutize(value, origin) {
  if (typeof value !== 'string' || !value) return undefined;
  try {
    const image = /^ipfs:superhero:images:(bafy[a-z2-7]{55})(-preview)?$/.exec(value);
    if (image) {
      const configured = process.env.PROFILE_MEDIA_PUBLIC_URL || process.env.VITE_PROFILE_MEDIA_PUBLIC_URL;
      const api = new URL(process.env.VITE_PROFILE_MEDIA_API_URL || API_BASE, origin);
      const base = configured ? new URL(configured, origin) : new URL('/profile-images', api);
      if (!['http:', 'https:'].includes(base.protocol) || base.search || base.hash || base.username || base.password) return undefined;
      return `${base.href.replace(/\/$/, '')}/images/${image[1]}/${image[2] ? 'thumb' : 'image'}.webp`;
    }
    const url = new URL(value, origin);
    return ['http:', 'https:'].includes(url.protocol) ? url.href : undefined;
  } catch { return undefined; }
}

function postImages(media, origin) {
  return Array.isArray(media) ? media.map(value => absolutize(value, origin)).filter(Boolean) : [];
}

const BASE_API = API_BASE.replace(/\/$/, '');

async function fetchJson(url){
  try {
    const r = await fetch(url, { headers: { accept: 'application/json' } });
    if (r.ok) return await r.json();
  } catch {}
  return null;
}

// The three entity fetches the SEO <head> injector already relies on, factored out so the
// per-entity markdown routes below hit the same production API path with the same fallbacks.
async function fetchPost(segment){
  let data = await fetchJson(`${BASE_API}/api/posts/${encodeURIComponent(segment)}`);
  if (!data && /^\d+$/.test(segment)) {
    data = await fetchJson(`${BASE_API}/api/posts/${encodeURIComponent(`${segment}_v3`)}`);
  }
  if (!data) {
    const sdata = await fetchJson(`${BASE_API}/api/posts?search=${encodeURIComponent(segment)}&limit=1&page=1`);
    const first = Array.isArray(sdata?.items) ? sdata.items[0] : null;
    if (first?.id) data = await fetchJson(`${BASE_API}/api/posts/${encodeURIComponent(String(first.id))}`);
  }
  return newestArticlePost(data);
}

async function fetchAccount(address){
  return fetchJson(`${BASE_API}/api/accounts/${encodeURIComponent(address)}`);
}

async function fetchToken(name){
  return fetchJson(`${BASE_API}/api/tokens/${encodeURIComponent(String(name).toUpperCase())}`);
}

async function buildMeta(pathname, origin){
  if (pathname === '/welcome') {
    return {
      title: 'Welcome to Superhero',
      description: 'Pick your topics or try a practice story. Learn how to share a post, tip a creator and vote on community projects without a wallet.',
      canonical: `${origin}/welcome`,
      ogImage: `${origin}/manifesto/start/hero.webp`,
    };
  }
  // Root
  if (pathname === '/' || pathname === '') {
    return {
      title: 'Superhero – Posts, creators and community tokens',
      description: 'Read posts by hashtag, follow creators and send tips in AE. Explore and trade community tokens on Superhero.',
      canonical: `${origin}/`,
      ogImage: `${origin}/og-default.png`,
      jsonLd: {
        '@context': 'https://schema.org',
        '@type': 'WebSite',
        name: 'Superhero',
        url: origin,
      },
    };
  }

  // Trends page
  if (pathname === '/trends' || pathname === '/trends/tokens') {
    return {
      title: 'Discover communities – Superhero',
      description: 'Find your community by hashtag. Read posts, join the chat and see which projects token holders can fund.',
      canonical: `${origin}/trends/tokens`,
      ogImage: `${origin}/og-default.png`,
      jsonLd: {
        '@context': 'https://schema.org',
        '@type': 'WebSite',
        name: 'Superhero',
        url: `${origin}/trends/tokens`,
      },
    };
  }

  // Post
  const pm = pathname.match(/^\/post\/([^/]+)/);
  if (pm) {
    const segment = pm[1];
    const data = await fetchPost(segment);
    if (data) {
      const raw = stripTokenTagEnvelopes(String(data?.content || ''));
      const content = raw.replace(/\s+/g,' ').trim();
      const images = postImages(data.media, origin);
      return {
        title: `${truncate(content,80) || 'Post'} – Superhero`,
        description: truncate(content,200) || 'View post on Superhero, the crypto social network.',
        canonical: `${origin}/post/${data?.slug || segment}`,
        ogImage: images[0] || `${origin}/og-default.png`,
        ogType: 'article',
        jsonLd: {
          '@context': 'https://schema.org',
          '@type': 'SocialMediaPosting',
          headline: truncate(content,120) || 'Post',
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
    return { title: 'Post – Superhero', canonical: `${origin}/post/${segment}`, ogImage: `${origin}/og-default.png`, ogType: 'article' };
  }

  // Article
  const article = await articleMeta(pathname, origin, { api: BASE_API, absolutize, truncate });
  if (article) return article;

  // User
  const um = pathname.match(/^\/users\/([^/]+)/);
  if (um) {
    const address = um[1];
    const data = await fetchAccount(address);
    const bio = String(data?.bio || '').trim();
    const display = data?.chain_name ? String(data.chain_name) : address;
    return {
      // chain_name-first title, matching netlify/edge-functions/seo.ts; raw address only when unnamed.
      title: `${display} – Profile – Superhero`,
      description: bio ? truncate(bio,200) : 'View profile on Superhero, the crypto social network.',
      canonical: `${origin}/users/${address}`,
      ogImage: `${origin}/og-default.png`,
      ogType: 'profile',
      jsonLd: {
        '@context': 'https://schema.org',
        '@type': 'Person',
        name: display,
        identifier: address,
        description: bio || undefined,
        image: `${origin}/og-default.png`,
      },
    };
  }

  // Token (new route)
  const tm = pathname.match(/^\/trends\/tokens\/([^/]+)/);
  if (tm) {
    const tokenName = tm[1];
    const address = tokenName.toUpperCase();
    const data = await fetchToken(tokenName);
    if (data) {
      const symbol = data?.symbol || data?.name || address;
      const desc = data?.metaInfo?.description || `Read #${symbol} posts, join the chat, explore the community treasury, vote and trade.`;
      const tokenImg = absolutize((data?.logo_url || data?.image_url || data?.logo), origin);
      return {
        title: `#${symbol} community – Superhero`,
        description: truncate(desc,200),
        canonical: `${origin}/trends/tokens/${tokenName}`,
        ogImage: tokenImg || `${origin}/og-default.png`,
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
    return { title: `#${address} community – Superhero`, canonical: `${origin}/trends/tokens/${tokenName}`, ogImage: `${origin}/og-default.png` };
  }

  // Legacy token route: /trending/tokens/:name → canonical to /trends/tokens/:name
  const tml = pathname.match(/^\/trending\/tokens\/([^/]+)/);
  if (tml) {
    const tokenName = tml[1];
    const address = tokenName.toUpperCase();
    const data = await fetchToken(tokenName);
    if (data) {
      const symbol = data?.symbol || data?.name || address;
      const desc = data?.metaInfo?.description || `Read #${symbol} posts, join the chat, explore the community treasury, vote and trade.`;
      const tokenImg = absolutize((data?.logo_url || data?.image_url || data?.logo), origin);
      return {
        title: `#${symbol} community – Superhero`,
        description: truncate(desc,200),
        canonical: `${origin}/trends/tokens/${tokenName}`,
        ogImage: tokenImg || `${origin}/og-default.png`,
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
    return { title: `#${address} community – Superhero`, canonical: `${origin}/trends/tokens/${tokenName}`, ogImage: `${origin}/og-default.png` };
  }

  // Trends accounts
  const ta = pathname.match(/^\/trends\/accounts\/([^/]+)/);
  if (ta) {
    const address = ta[1];
    return {
      title: `Account Activity – ${address} – Superhero`,
      description: 'View account activity, holders, and posts on Superhero.',
      canonical: `${origin}/trends/accounts/${address}`,
      ogImage: `${origin}/og-default.png`,
    };
  }

  // DAO routes (basic metadata)
  const dao = pathname.match(/^\/trends\/dao\/([^/]+)$/);
  if (dao) {
    const sale = dao[1];
    return {
      title: `Community treasury – ${sale} – Superhero`,
      description: 'See the community treasury, project proposals and votes on Superhero.',
      canonical: `${origin}/trends/dao/${sale}`,
      ogImage: `${origin}/og-default.png`,
    };
  }
  const daov = pathname.match(/^\/trends\/dao\/([^/]+)\/vote\/([^/]+)\/([^/]+)$/);
  if (daov) {
    const sale = daov[1];
    const voteId = daov[2];
    return {
      title: `Community vote ${voteId} – ${sale} – Superhero`,
      description: 'Vote details on Superhero.',
      canonical: `${origin}/trends/dao/${sale}/vote/${voteId}/${daov[3]}`,
      ogImage: `${origin}/og-default.png`,
      ogType: 'article',
    };
  }

  // Tx queue
  const txq = pathname.match(/^\/tx-queue\/([^/]+)/);
  if (txq) {
    const id = txq[1];
    return {
      title: `Transaction ${id} – Superhero`,
      description: 'Track pending transaction status on Superhero.',
      canonical: `${origin}/tx-queue/${id}`,
      ogImage: `${origin}/og-default.png`,
    };
  }

  // Static pages
  if (pathname === '/home') {
    return {
      title: 'The human revolution – Superhero',
      description: 'Superhero is a social network you can help run. Publish on-chain, tip creators directly and vote on what your community funds.',
      canonical: `${origin}/home`,
      ogImage: `${origin}/manifesto/cover.webp`,
    };
  }
  if (pathname === '/terms') {
    return { title: 'Terms of Service – Superhero', description: 'Superhero terms of service.', canonical: `${origin}/terms`, ogImage: `${origin}/og-default.png` };
  }
  if (pathname === '/privacy') {
    return { title: 'Privacy Policy – Superhero', description: 'How Superhero handles your data.', canonical: `${origin}/privacy`, ogImage: `${origin}/og-default.png` };
  }
  if (pathname === '/faq') {
    return {
      title: 'FAQ – Superhero',
      description: 'Frequently asked questions.',
      canonical: `${origin}/faq`,
      ogImage: `${origin}/og-default.png`,
      jsonLd: buildFaqPageJsonLd(),
    };
  }
  if (pathname.startsWith('/meet')) {
    return { title: 'Meet – Superhero', description: 'Join a Superhero meeting.', canonical: `${origin}${pathname}`, ogImage: `${origin}/og-default.png` };
  }

  return { title: 'Superhero', canonical: `${origin}${pathname}`, ogImage: `${origin}/og-default.png` };
}

// Per-entity markdown variants for agent crawlers. The SPA body is client-rendered
// (`<div id="root">`) and most agent crawlers do not execute JS, so they see nothing. These
// `.md` routes answer the same three entities the <head> injector fetches, as plain markdown.
function fmtNum(v){
  const n = Number(v);
  if (!isFinite(n)) return undefined;
  if (n === 0) return '0';
  if (Math.abs(n) >= 1) return n.toLocaleString('en-US', { maximumFractionDigits: 4 });
  return Number(n.toPrecision(4)).toString();
}

function mdStatLines(rows){
  return rows.filter(([, v]) => v !== undefined && v !== null && v !== '').map(([k, v]) => `- ${k}: ${v}`).join('\n');
}

function postMarkdown(data, segment, origin){
  const content = stripTokenTagEnvelopes(String(data?.content || '')).trim();
  const sender = data?.sender || {};
  const address = sender.address || data?.sender_address || '';
  const author = sender.public_name || address || 'Unknown';
  const media = postImages(data.media, origin);
  const stats = mdStatLines([
    ['Author', address && author !== address ? `${author} (${address})` : (author || address)],
    ['Comments', data?.total_comments],
    ['Posted', data?.created_at],
    ['URL', `${origin}/post/${data?.slug || segment}`],
  ]);
  const parts = [`# Post by ${author}`, content || '_No text content._'];
  if (media.length) parts.push(media.map((m, i) => `![media ${i + 1}](${m})`).join('\n'));
  parts.push(stats);
  return parts.join('\n\n') + '\n';
}

function userMarkdown(data, address, origin){
  const name = data?.public_name || data?.chain_name || address;
  const bio = String(data?.bio || data?.profile?.bio || '').trim();
  const stats = mdStatLines([
    ['Address', address],
    ['Chain name', data?.chain_name || undefined],
    ['Tokens created', data?.total_created_tokens],
    ['Holdings', data?.holdings_count],
    ['Total volume (AE)', fmtNum(data?.total_volume)],
    ['Transactions', data?.total_tx_count],
    ['URL', `${origin}/users/${address}`],
  ]);
  return [`# ${name}`, bio || '_No bio._', stats].join('\n\n') + '\n';
}

function tokenMarkdown(data, tokenName, origin){
  const symbol = data?.symbol || data?.name || tokenName.toUpperCase();
  const desc = String(data?.metaInfo?.description || '').trim();
  const priceAe = fmtNum(data?.price_data?.ae ?? data?.price);
  const priceUsd = fmtNum(data?.price_data?.usd);
  const stats = mdStatLines([
    ['Name', data?.name],
    ['Symbol', data?.symbol],
    ['Contract', data?.address],
    ['Sale contract', data?.sale_address],
    ['Price', priceAe !== undefined ? `${priceAe} AE${priceUsd !== undefined ? ` (~$${priceUsd})` : ''}` : undefined],
    ['Holders', data?.holders_count],
    ['Transactions', data?.tx_count],
    ['Trending score', data?.trending_score],
    ['Creator', data?.creator_address],
    ['Created', data?.created_at],
    ['URL', `${origin}/trends/tokens/${tokenName}`],
  ]);
  return [`# #${symbol}`, desc || `Explore #${symbol} token, trades, holders and posts on Superhero.`, stats].join('\n\n') + '\n';
}

function sendMarkdown(res, body){
  res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
  res.send(body);
}

function sendMarkdownNotFound(res){
  res.status(404).type('text/markdown; charset=utf-8').send('# Not found\n\nNo such entity.\n');
}

// The policy itself lives in ./lib/csp.cjs so scripts/check-csp-origins.cjs can diff its
// allowlist against the built bundle and the directives can be asserted in tests.
const { buildCsp } = createCspPolicy();

// --- crawlable internal-link hubs -----------------------------------------------------
// Server-rendered directory pages that emit real <a> links to gate-passing profiles and posts,
// giving user/post pages the crawl path token pages already have via /trends/tokens. These are
// standalone HTML (no SPA bundle, no scripts), so they carry their own tight, script-free CSP
// rather than the nonce'd application policy above.
function hubCsp() {
  return [
    "default-src 'none'",
    "style-src 'unsafe-inline'",
    "img-src 'self' https: data:",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
    'upgrade-insecure-requests',
  ].join('; ');
}

function hubPageParam(req) {
  const p = parseInt(req.query.page, 10);
  return Number.isFinite(p) && p > 0 ? p : 1;
}

async function fetchListPage(pathAndQuery) {
  const r = await fetch(`${API_BASE.replace(/\/$/, '')}${pathAndQuery}`, { headers: { accept: 'application/json' } });
  if (!r.ok) return null;
  return r.json();
}

function sendHub(res, html, status = 200) {
  res.status(status);
  res.setHeader('Content-Security-Policy', hubCsp());
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.send(html);
}

async function sendHubIndex(req, res) {
  const origin = `${req.protocol}://${req.get('host')}`;
  sendHub(res, hubs.renderHubIndex(origin));
}

async function sendUserHub(req, res) {
  const origin = `${req.protocol}://${req.get('host')}`;
  const page = hubPageParam(req);
  let links = [];
  let totalPages = 1;
  try {
    const data = await fetchListPage(`/api/accounts?order_by=total_tx_count&order_direction=DESC&limit=${hubs.HUB_PAGE_SIZE}&page=${page}`);
    const items = Array.isArray(data?.items) ? data.items : [];
    links = hubs.filterHubAccounts(items).map((a) => hubs.accountHubLink(a, origin));
    totalPages = Number(data?.meta?.totalPages) || 1;
  } catch {}
  const html = hubs.hubListPage({ section: 'users', origin, page, links, totalPages });
  sendHub(res, html, hubs.hubStatusCode(page, links.length));
}

async function sendPostHub(req, res) {
  const origin = `${req.protocol}://${req.get('host')}`;
  const page = hubPageParam(req);
  let links = [];
  let totalPages = 1;
  try {
    const data = await fetchListPage(`/api/posts?limit=${hubs.HUB_PAGE_SIZE}&page=${page}`);
    const items = Array.isArray(data?.items) ? data.items : [];
    links = items.map((p) => hubs.postHubLink(p, origin));
    totalPages = Number(data?.meta?.totalPages) || 1;
  } catch {}
  const html = hubs.hubListPage({ section: 'posts', origin, page, links, totalPages });
  sendHub(res, html, hubs.hubStatusCode(page, links.length));
}

// The single place the SPA document is rendered. It reuses the nonce the security-header
// middleware already put on the response, so the header and the document's
// `nonce="__CSP_NONCE__"` placeholders cannot disagree.
async function sendSpaDocument(req, res) {
  const nonce = res.locals.cspNonce;
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  try {
    const origin = `${req.protocol}://${req.get('host')}`;
    const meta = await buildMeta(req.path, origin);
    res.send(injectHead(envInject(indexHtml), meta).replaceAll('__CSP_NONCE__', nonce));
  } catch (e) {
    res.send(indexHtml.replaceAll('__CSP_NONCE__', nonce));
  }
}

const app = express();

// Transport headers on everything, assets included — nosniff matters most on the JS and CSS
// under /assets. Mirrors the set netlify.toml applies, so the two deploy targets agree.
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'interest-cohort=()');
  if (req.secure || req.get('x-forwarded-proto') === 'https') {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains; preload');
  }
  next();
});

// Per-entity markdown for agent crawlers, matched on the decoded path so it runs ahead of the
// static and SPA-document handlers that would otherwise answer `.md` with HTML. Kept before the
// CSP/nonce middleware since a markdown body carries no scripts to protect.
const MD_ROUTES = [
  { re: /^\/post\/(.+)\.md$/, fetch: fetchPost, render: postMarkdown },
  { re: /^\/users\/(.+)\.md$/, fetch: fetchAccount, render: userMarkdown },
  { re: /^\/trends\/tokens\/(.+)\.md$/, fetch: fetchToken, render: tokenMarkdown },
];
app.use(async (req, res, next) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') return next();
  const pathname = decodedPath(req.path);
  const route = MD_ROUTES.find((r) => r.re.test(pathname));
  if (!route) return next();
  const key = pathname.match(route.re)[1];
  try {
    const data = await route.fetch(key);
    if (!data) return sendMarkdownNotFound(res);
    const origin = `${req.protocol}://${req.get('host')}`;
    return sendMarkdown(res, route.render(data, key, origin));
  } catch {
    return sendMarkdownNotFound(res);
  }
});

// Content-hashed, immutable subresources. Mounted ahead of the CSP so the ~1.5 kB policy is not
// repeated across ~150 chunk requests per cold load; nothing under /assets can be a document.
const assetRoot = path.join(DIST_DIR, 'assets');
const assetOptions = { immutable: true, maxAge: '1y' };
app.use('/assets', encodedAssets(assetRoot, assetOptions), express.static(assetRoot, assetOptions));

// CSP before routing, so coverage never depends on which mount or route wins. Anything that
// slips past the *.html handler below is still served under the policy, and since the nonce
// cannot match the raw `__CSP_NONCE__` placeholders in dist/index.html, such a response is inert
// rather than unprotected.
app.use((req, res, next) => {
  res.locals.cspNonce = crypto.randomBytes(16).toString('base64');
  res.setHeader('Content-Security-Policy', buildCsp(res.locals.cspNonce));
  res.setHeader('Reporting-Endpoints', `csp-endpoint="${CSP_REPORT_PATH}"`);
  next();
});

// Violation sink. Report bodies are attacker-writable, so they are only logged — nothing here
// parses them into state the server acts on.
app.post(
  CSP_REPORT_PATH,
  express.json({
    type: ['application/csp-report', 'application/reports+json', 'application/json'],
    limit: '16kb',
  }),
  (req, res) => {
    const reports = Array.isArray(req.body) ? req.body : [req.body];
    for (const report of reports) {
      const body = report?.body || report?.['csp-report'] || {};
      console.warn(
        '[csp] %s blocked %s',
        body.effectiveDirective || body['violated-directive'] || '?',
        body.blockedURL || body['blocked-uri'] || '?',
      );
    }
    res.status(204).end();
  },
);

app.use('/og-default.png', express.static(path.join(DIST_DIR, 'og-default.png')));

// Apple Associated Domains fetches this extensionless file directly. Express static ignores
// dot-directories by default, so serve it explicitly with the required JSON content type before
// the SPA fallback can answer the crawler with index.html.
app.get('/.well-known/apple-app-site-association', (req, res) => {
  res.setHeader('Cache-Control', 'public, max-age=3600');
  res.type('application/json');
  res.send(fs.readFileSync(APPLE_APP_SITE_ASSOCIATION, 'utf8'));
});

// Curated sitemap: an in-memory buffer a background timer refreshes (see lib/sitemap.cjs). This
// handler MUST be registered before express.static below — dist/sitemap.xml is a real file copied
// from public/, and static would win otherwise (same class as the HARDEN-04 `index: false` bug).
// Until the first build lands, fall back to that static 9-URL file so a cold start never 404s.
const sitemap = createSitemapEngine({ apiBase: API_BASE });
app.get('/sitemap.xml', (req, res) => {
  res.setHeader('Content-Type', 'application/xml; charset=utf-8');
  const buffer = sitemap.getBuffer();
  if (buffer) {
    res.setHeader('X-Sitemap-Source', 'buffer');
    res.setHeader('X-Sitemap-Generated-At', sitemap.getGeneratedAt());
    return res.send(buffer);
  }
  res.setHeader('X-Sitemap-Source', 'static-fallback');
  try {
    return res.send(fs.readFileSync(path.join(DIST_DIR, 'sitemap.xml'), 'utf8'));
  } catch (e) {
    return res.status(503).send('<!-- sitemap warming up -->');
  }
});

// Route literal *.html requests to the document handler before express.static can answer them
// off disk. Suffix-matched on the decoded path, so it also covers `/./index.html` and, on a
// case-insensitive filesystem, `/INDEX.HTML`.
app.use((req, res, next) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') return next();
  if (!/\.html?$/i.test(decodedPath(req.path))) return next();
  return sendSpaDocument(req, res);
});

// `index: false` so a directory-style request for `/` reaches the SEO route handlers below
// instead of being answered with the raw dist/index.html.
app.use(express.static(DIST_DIR, {
  maxAge: '1d',
  index: false,
  setHeaders: (res, filePath) => {
    // A service worker script must never be answered from a stale cache: the browser's update
    // check is the ONLY way a worker is replaced, so a cached copy makes a shipped fix invisible
    // for as long as that entry lives.
    if (/-sw\.js$/.test(filePath)) res.setHeader('Cache-Control', 'no-cache');
  },
}));

// Subresource requests must 404 rather than fall through to the SPA document below — see
// lib/subresource.cjs for what that prevents and how a request is classified.
app.use((req, res, next) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') return next();
  if (!isSubresourceRequest(decodedPath(req.path), req.get('sec-fetch-dest'))) return next();
  return res.status(404).type('text/plain').send('Not found');
});

// Crawlable hubs — registered before the SPA routes and catch-all so they render
// their own link lists rather than falling through to the client bundle.
app.get('/hubs', sendHubIndex);
app.get('/hubs/users', sendUserHub);
app.get('/hubs/posts', sendPostHub);

// Express 5 (path-to-regexp v8) has no bare `*`: a wildcard must be its own named segment.
// The `/voting*`-style suffix patterns have no direct equivalent, so they become the literal
// route plus its subtree; anything else they used to catch (`/votingfoo`) still lands on the
// same handler via the catch-all below, so what is served is unchanged.
app.get([
  '/',
  '/post/:id',
  '/users/:address',
  '/users/*splat',
  '/trends/tokens/:name',
  '/trends',
  '/trends/*splat',
  '/trending',
  '/trending/*splat',
  '/defi/*splat',
  '/voting',
  '/voting/*splat',
  '/explore',
  '/explore/*splat',
  '/swap',
  '/swap/*splat',
  '/pool',
  '/pool/*splat',
], sendSpaDocument);

// Catch-all: serve SPA with basic SEO
app.get('/*splat', sendSpaDocument);

app.listen(PORT, () => {
  console.log(`[server] listening on :${PORT}`);
  sitemap.start(); // build the sitemap buffer at boot, then every 6h.
});
