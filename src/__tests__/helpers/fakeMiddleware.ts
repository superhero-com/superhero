/**
 * A middleware JSON response as aeternity's middleware writes it: integers are bare JSON numbers,
 * so `JSON.parse` rounds any past 2^53, unless the request asked for `int-as-string=true`, which
 * turns every integer into a string. Give integer fields as bigint or number.
 */
export function middlewareResponse(body: unknown, requestUrl: string, status = 200) {
  const asStrings = new URL(requestUrl).searchParams.get('int-as-string') === 'true';
  const marked = JSON.stringify(body, (_key, value) => {
    if (typeof value === 'bigint' || Number.isInteger(value)) {
      // String(1e21) is "1e+21"; BigInt spells out every digit.
      const digits = BigInt(value).toString();
      return asStrings ? digits : `__integer__${digits}`;
    }
    return value;
  });
  return new Response(marked.replace(/"__integer__(-?\d+)"/g, '$1'), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}
