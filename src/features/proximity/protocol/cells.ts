import { S2CellId, S2LatLng } from 'nodes2ts';

import { S2_LEVEL } from './constants';

export interface CellTokens {
  city: string;
  neighborhood: string;
}

/** The only place coordinates enter the protocol; they never leave it. */
export function cellsAt(lat: number, lng: number): CellTokens {
  const leaf = S2CellId.fromPoint(S2LatLng.fromDegrees(lat, lng).toPoint());
  return {
    city: leaf.parentL(S2_LEVEL.city).toToken(),
    neighborhood: leaf.parentL(S2_LEVEL.neighborhood).toToken(),
  };
}

/** Canonical S2 token of a valid cell at exactly `level`. */
export function isCellToken(token: unknown, level: number): token is string {
  if (typeof token !== 'string' || !/^[0-9a-f]{1,16}$/.test(token)) return false;
  const cell = S2CellId.fromToken(token);
  return cell.isValid() && cell.level() === level && cell.toToken() === token;
}

export function parentToken(token: string, level: number): string {
  return S2CellId.fromToken(token).parentL(level).toToken();
}

/**
 * Same-level cells sharing an edge or a corner, sorted: eight, or seven at a
 * cube corner (the library can list a corner neighbor twice).
 */
export function neighbors(token: string): string[] {
  const cell = S2CellId.fromToken(token);
  const tokens = cell.getAllNeighbors(cell.level()).map((c) => c.toToken());
  return [...new Set(tokens)].sort();
}

export function sameOrNeighbor(a: string, b: string): boolean {
  return a === b || neighbors(a).includes(b);
}
