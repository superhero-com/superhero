import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import en from '@/locales/en.json';
import ar from '@/locales/ar.json';
import ru from '@/locales/ru.json';
import zh from '@/locales/zh.json';

describe('connect modal copy', () => {
  it('explains the wallet and separates setup from existing accounts', () => {
    const copy = en.common.walletAccess;
    expect(copy.title).toBe('Your wallet.');
    expect(copy.title).not.toMatch(/edit/i);
    expect(copy.create).toMatch(/create a wallet/i);
    expect(copy.existing).toMatch(/existing wallet/i);
    expect(copy.lead).toMatch(/receive AE/);
  });

  it('uses translated copy without competing defaults inside the two wallet choices', () => {
    const source = ['../OnboardingModal.tsx', '../../PasskeyConnectCard.tsx']
      .map((file) => fs.readFileSync(path.resolve(__dirname, file), 'utf-8')).join('\n');
    expect(source).toContain("keyPrefix: 'walletAccess'");
    expect(source).not.toContain('defaultValue:');
  });

  it.each([ar, ru, zh])('has all the wallet prompts in locale %#', (locale) => {
    const words = locale.common.walletAccess;
    expect(Object.keys(words).sort()).toEqual(Object.keys(en.common.walletAccess).sort());
    expect(words.fallback).toContain('{{errorMsg}}');
    expect(Object.values(words).every(Boolean)).toBe(true);
  });
});
