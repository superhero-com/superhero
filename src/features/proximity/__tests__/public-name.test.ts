// @vitest-environment node
import { describe, expect, it } from 'vitest';

import { FRIENDS } from '../protocol/__tests__/fixtures';
import { cleanPublicName, MAX_PUBLIC_NAME } from '../public-name';

const [BOB, CAROL] = FRIENDS;

describe('cleanPublicName', () => {
  it('keeps a name as it is, joiners and flags included', () => {
    const names = ['bob.chain', 'می\u200Cخواهم', '👩\u200D💻', '🏴\u{E0067}\u{E0062}\u{E0073}\u{E0063}\u{E0074}\u{E007F}'];
    expect(names.map((name) => cleanPublicName(name, BOB))).toEqual(names);
  });

  it('takes out characters that could make a name read as something else', () => {
    expect(cleanPublicName(' bob\u202Eniahc.\u2066\u200B\n ', BOB)).toBe('bobniahc.');
  });

  it('is no name when empty, or an address, whosever it is', () => {
    const none = [null, '', ' \u200B ', BOB, CAROL, `\u2066${CAROL}`];
    expect(none.map((name) => cleanPublicName(name, BOB))).toEqual(none.map(() => null));
  });

  it('cuts a long name, never through a character', () => {
    expect(cleanPublicName('😀'.repeat(MAX_PUBLIC_NAME + 1), BOB)).toBe('😀'.repeat(MAX_PUBLIC_NAME));
  });
});
