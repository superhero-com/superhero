import { runInNewContext } from 'node:vm';
import { expect, it } from 'vitest';
import { routeFiles, routeScript } from '../../scripts/vite-route-preload.mjs';

const files = routeFiles({
  home: {
    isDynamicEntry: true,
    facadeModuleId: 'C:\\repo\\src\\features\\manifesto\\Home.tsx',
    fileName: 'assets/Home.js',
    viteMetadata: { importedCss: new Set(['assets/Home.css']) },
  },
  feed: {
    isDynamicEntry: true,
    facadeModuleId: '/repo/src/features/social/views/FeedList.tsx',
    fileName: 'assets/Feed.js',
  },
});

function links(pathname: string) {
  const added: HTMLLinkElement[] = [];
  runInNewContext(routeScript(files), {
    location: { pathname },
    document: {
      createElement: () => ({}),
      head: { appendChild: (link: HTMLLinkElement) => added.push(link) },
    },
  });
  return added;
}

it('preloads the cover, code and CSS only for Home', () => {
  expect(links('/home/')).toEqual([
    expect.objectContaining({ as: 'image', href: '/manifesto/cover.webp', fetchPriority: 'high' }),
    expect.objectContaining({ rel: 'modulepreload', href: '/assets/Home.js' }),
    expect.objectContaining({ rel: 'preload', as: 'style', href: '/assets/Home.css' }),
  ]);
  expect(links('/')).toEqual([expect.objectContaining({ href: '/assets/Feed.js' })]);
  expect(links('/post/123')).toEqual([]);
});
