import { describe, expect, it } from 'vitest';
import { defaultSave, migrate, SAVE_VERSION } from '@/save/save';

describe('save file', () => {
  it('a save from before shifts keeps its progress as the first shift of the level', () => {
    const old = { version: 1, coins: 120, purchases: ['broom'], completedLevels: ['level-1'], stars: { 'level-1': 2 } };
    const now = migrate(old);
    expect(now.version).toBe(SAVE_VERSION);
    expect(now.coins).toBe(120);
    expect(now.purchases).toEqual(['broom']);
    expect(now.completedShifts).toEqual(['level-1/1']);
    expect(now.stars).toEqual({ 'level-1/1': 2 });
    // the level is not done until all its shifts are
    expect(now.completedLevels).toEqual([]);
  });

  it('a current save is left as it is, and missing fields get their defaults', () => {
    const save = { ...defaultSave(), completedShifts: ['level-1/1', 'level-1/2'], stars: { 'level-1/2': 3 } };
    expect(migrate(save)).toEqual(save);
    expect(migrate({ version: SAVE_VERSION, coins: 5 }).completedShifts).toEqual([]);
  });
});
