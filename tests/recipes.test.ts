import { describe, expect, it } from 'vitest';
import { recipeStrip } from '@/rules/recipes';

const row = (r: Parameters<typeof recipeStrip>[0]) => recipeStrip(r).map((p) => p.ref).join(' ');

describe('recipe strip', () => {
  it('a salad is chopped and plated', () => {
    expect(row({ chop: 'tomato' })).toBe('tomato arrow knife arrow plate');
  });

  it('a soup goes through the pot', () => {
    expect(row({ chop: 'tomato', cook: true })).toBe('tomato arrow knife arrow pot arrow plate');
  });

  it('a sandwich: only the sausage is chopped, the bread joins after the knife', () => {
    expect(row({ chop: 'sausage', base: 'bread' })).toBe('sausage arrow knife plus bread arrow plate');
  });

  it('a bigger dish: the smaller dish on its plate first, then each extra chopped on top', () => {
    expect(row({ chop: 'tomato', extra: ['cucumber'] })).toBe('tomato arrow knife arrow plate plus cucumber arrow knife');
    expect(row({ chop: 'sausage', base: 'bread', extra: ['tomato'] })).toBe('sausage arrow knife plus bread arrow plate plus tomato arrow knife');
  });
});
