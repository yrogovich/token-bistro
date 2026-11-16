import { describe, expect, it } from 'vitest';
import { bestStars, levelStates, starsFor } from '@/rules/progress';

describe('stars for a shift', () => {
  it('three for a clean shift, one less per unhappy customer, never below zero', () => {
    expect([0, 1, 2, 3, 5].map(starsFor)).toEqual([3, 2, 1, 0, 0]);
  });

  it('a worse replay keeps the best result', () => {
    expect(bestStars(undefined, 2)).toBe(2);
    expect(bestStars(3, 1)).toBe(3);
    expect(bestStars(1, 3)).toBe(3);
  });
});

describe('levels on the map', () => {
  const order = ['level-1', 'level-2', 'level-3'];

  it('the first level is open from the start, the next one waits for it', () => {
    expect(levelStates(order, order, [])).toEqual({ 'level-1': 'open', 'level-2': 'locked', 'level-3': 'locked' });
    expect(levelStates(order, order, ['level-1'])).toEqual({ 'level-1': 'open', 'level-2': 'open', 'level-3': 'locked' });
  });

  it('a level that is not made yet cannot be entered, whatever is finished', () => {
    expect(levelStates(order, ['level-1'], ['level-1'])).toEqual({ 'level-1': 'open', 'level-2': 'soon', 'level-3': 'soon' });
  });
});
