// @vitest-environment node
import { describe, expect, it } from 'vitest';

import {
  cellsAt, isCellToken, neighbors, parentToken, sameOrNeighbor,
} from '../cells';
import { ACROSS_EDGE, BERLIN, BERLIN_FAR } from './fixtures';

// Expected tokens cross-checked against s2sphere (Python), an independent S2 port.
describe('cells', () => {
  it('maps a point to its city and neighborhood cells', () => {
    expect(cellsAt(52.5219, 13.4132)).toEqual({ city: '47a84c', neighborhood: '47a84e1' });
  });

  it('lists the eight cells around a neighborhood, across the city edge too', () => {
    expect(neighbors('47a84e1')).toEqual([
      '47a84dd',
      '47a84df',
      '47a84e3',
      '47a84e5',
      '47a84e7',
      '47a851d',
      '47a851f',
      '47a8521',
    ]);
  });

  it('lists seven distinct cells at a cube corner', () => {
    expect(neighbors('400004')).toEqual([
      '15554c',
      '155554',
      '3ffff4',
      '3ffffc',
      '40000c',
      '400014',
      '40001c',
    ]);
  });

  it('accepts only canonical tokens at exactly the expected level', () => {
    expect(isCellToken('47a84c', 9)).toBe(true);
    expect(isCellToken('47a84c', 12)).toBe(false);
    expect(isCellToken('47A84C', 9)).toBe(false);
    expect(isCellToken('47a84c0', 9)).toBe(false);
    expect(isCellToken('0', 9)).toBe(false);
    expect(isCellToken(0x47a84c, 9)).toBe(false);
  });

  it('treats neighbors as the same area and anything further as different', () => {
    expect(sameOrNeighbor(BERLIN.neighborhood!, ACROSS_EDGE.neighborhood!)).toBe(true);
    expect(sameOrNeighbor(BERLIN.neighborhood!, BERLIN_FAR.neighborhood!)).toBe(false);
    expect(parentToken(ACROSS_EDGE.neighborhood!, 9)).toBe(ACROSS_EDGE.city);
  });
});
