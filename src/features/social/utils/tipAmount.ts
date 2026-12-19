/** Parse once. The integer validated here is the one passed to spend. */
export function parseTipAmount(raw: string) {
  if (!raw) return {};
  if (!/^(?:\d+(?:[.,]\d*)?|[.,]\d+)$/.test(raw) || raw.length > 100) return { error: 'invalidAmount' };
  const [whole, fraction = ''] = raw.replace(',', '.').split('.');
  if (fraction.length > 18) return { error: 'precision' };
  const value = BigInt((whole || '0') + fraction.padEnd(18, '0'));
  if (!value) return { error: 'zeroAmount' };
  return { value };
}
