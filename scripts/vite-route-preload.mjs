// Start the matching page alongside the app shell. Only hint at the page's
// own code and styles, never its optional tools or a different route's assets.
const routes = new Map([
  ['features/welcome/Welcome.tsx', '/welcome'],
  ['features/manifesto/Home.tsx', '/home'],
  ['features/social/views/FeedList.tsx', '/'],
  ['features/trending/views/TokenList.tsx', '/trends/tokens'],
  ['features/articles/ArticlesList.tsx', '/articles'],
  ['features/shorts/shorts-page.tsx', '/shorts'],
]);

export function routeFiles(bundle) {
  const files = [];
  for (const chunk of Object.values(bundle)) {
    if (!chunk.isDynamicEntry) continue;
    const source = chunk.facadeModuleId?.replace(/\\/g, '/').split('/src/').pop();
    const route = routes.get(source);
    if (route) files.push([route, [chunk.fileName, ...(chunk.viteMetadata?.importedCss ?? [])]]);
  }
  return files;
}

export const routeScript = (files) => `(function () {
  var path = location.pathname.replace(/\\/$/, '') || '/';
  try {
    if (path === '/' && !location.search && !location.hash &&
        !localStorage.getItem('sh:welcome:v1') && !(JSON.parse(localStorage.getItem('sh:interests:v1')) || []).length &&
        !JSON.parse(localStorage.getItem('account:activeAccount'))) {
      path = '/welcome';
    }
  } catch {}
  var files = new Map(${JSON.stringify(files)}).get(path);
  if (!files) return;
  if (path === '/home' || (path === '/welcome' && !location.search)) {
    var cover = document.createElement('link');
    cover.rel = 'preload';
    cover.as = 'image';
    cover.fetchPriority = 'high';
    cover.href = path === '/home' ? '/manifesto/cover.webp' : '/manifesto/start/hero.webp';
    document.head.appendChild(cover);
  }
  files.forEach(function (name) {
    var link = document.createElement('link');
    var css = name.endsWith('.css');
    link.rel = css ? 'preload' : 'modulepreload';
    link.as = css ? 'style' : 'script';
    link.crossOrigin = '';
    link.href = '/' + name;
    document.head.appendChild(link);
  });
})();`;

export function routePreload() {
  return {
    name: 'route-preload',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler: (_html, { bundle }) => [{
        tag: 'script',
        attrs: { nonce: '__CSP_NONCE__' },
        children: routeScript(routeFiles(bundle)),
        injectTo: 'head-prepend',
      }],
    },
  };
}
