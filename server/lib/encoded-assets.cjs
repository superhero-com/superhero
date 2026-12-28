const Negotiator = require('negotiator');
const { readdirSync } = require('node:fs');

// Only negotiate prebuilt variants of existing, hashed JS/CSS. Never touch
// HTML (request-specific nonce), range requests, or the SPA fallback.
function encodedAssets(root, options) {
  const files = new Set(readdirSync(root));
  return (req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    const name = req.path.slice(1);
    if (!files.has(name) || !/\.(js|css)$/.test(name)) return next();
    const variants = [];
    if (files.has(name + '.br')) variants.push('br');
    if (files.has(name + '.gz')) variants.push('gzip');
    if (!variants.length) return next();
    res.vary('Accept-Encoding');
    if (!req.get('Accept-Encoding') || req.get('Range')) return next();
    // Browser order often starts with gzip. Prefer Brotli for equal quality
    // while still respecting explicit q-values and unsupported encodings.
    const encoding = new Negotiator(req).encoding([...variants, 'identity'], { preferred: variants });
    if (!encoding) return res.sendStatus(406);
    if (encoding === 'identity') return next();
    res.type(name.endsWith('.css') ? 'css' : 'js');
    res.set('Content-Encoding', encoding);
    return res.sendFile(name + (encoding === 'br' ? '.br' : '.gz'), { root, ...options });
  };
}

module.exports = { encodedAssets };
