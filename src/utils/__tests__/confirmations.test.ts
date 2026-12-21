import { describe, expect, it } from 'vitest';

import { confirmationsAt } from '../confirmations';

describe('confirmationsAt', () => {
  it('counts the block that holds the transaction and every block after it', () => {
    expect(confirmationsAt(100, 100)).toBe(1);
    expect(confirmationsAt(100, 104)).toBe(5);
  });

  it('counts at least one while the app has not yet seen the block the middleware has', () => {
    expect(confirmationsAt(100, 98)).toBe(1);
  });

  it('gives nothing until the block and the current height are both known', () => {
    expect(confirmationsAt(100, null)).toBeUndefined();
    expect(confirmationsAt(100, undefined)).toBeUndefined();
    expect(confirmationsAt(undefined, 104)).toBeUndefined();
  });
});
