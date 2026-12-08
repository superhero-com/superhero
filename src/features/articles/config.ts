/**
 * Articles need superhero-api endpoints that are not live yet, so the routes and
 * in-post previews stay off in production builds until the API ships.
 * `VITE_ENABLE_ARTICLES=true` turns them on in a build; dev servers have them on.
 */
export const ARTICLES_ENABLED = import.meta.env.DEV || import.meta.env.VITE_ENABLE_ARTICLES === 'true';

/** Local sample articles for `npm run dev` only. Never part of a production bundle. */
export const ARTICLES_DEMO = import.meta.env.DEV && import.meta.env.VITE_ARTICLES_DEMO === '1';
