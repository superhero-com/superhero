// Keep each hashtag's artwork stable across visits, devices and languages.
const covers = ['city', 'signal', 'cover', 'trends', 'garden', 'keys', 'hashtag', 'writer'];
const themes: Record<string, string> = {
  MUSIC: 'music',
  'WORD-CRAFT': 'writer',
  AENS: 'keys',
  TROLL: 'hashtag',
  IMAE: 'trends',
  MOON: 'city',
  GOLD: 'price',
  OPENCLAW: 'openclaw',
  'SUPERHERO-COM': 'cover',
  SUPERHERO: 'cover',
  AI: 'signal',
  ART: 'writer',
  FILM: 'camera',
  MOVIES: 'camera',
  PHOTO: 'camera',
  BOOKS: 'writer',
  SCIENCE: 'city',
  NATURE: 'garden',
  CLIMATE: 'garden',
  ROCK: 'concert',
  TECHNO: 'concert',
  HIPHOP: 'music',
  CRYPTO: 'keys',
  BITCOIN: 'keys',
};

export function communityIdentity(tag: string) {
  const name = tag.toUpperCase();
  const hash = Array.from(name).reduce((n, c) => (n * 31 + c.charCodeAt(0)) % covers.length, 0);
  const art = themes[name] ?? covers[hash];
  let topic = 'default';
  if (art === 'music' || art === 'concert') topic = 'music';
  if (art === 'openclaw') topic = 'openclaw';
  return { art, topic };
}
