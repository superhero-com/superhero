export const normalizeName = (value: string) => value.trim().toLowerCase();

export const normalizeChainNameLabel = (value: string) => (
  normalizeName(value).replace(/\.chain$/u, '')
);

const hasChainNameValue = (value: unknown) => (
  typeof value === 'string' && /^[^.\s]+\.chain$/iu.test(value.trim())
);

export const knownChainName = (...values: unknown[]) => values.some(hasChainNameValue);
