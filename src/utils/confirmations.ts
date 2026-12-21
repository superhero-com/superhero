/**
 * Blocks that hold a transaction mined at `blockNumber`, its own included, as of `currentHeight`.
 * Nothing until both are known. At least 1, as the app's height can lag the middleware's.
 */
export function confirmationsAt(
  blockNumber: number | undefined,
  currentHeight: number | null | undefined,
): number | undefined {
  if (!blockNumber || currentHeight == null) return undefined;
  return Math.max(1, currentHeight - blockNumber + 1);
}
