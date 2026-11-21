import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { LevelSchema, MusicSchema, SfxSchema } from '@/content/schema';
import { badTokens, noteFreq, parseTrack, tokens } from '@/audio/score';

const music = MusicSchema.parse(JSON.parse(readFileSync('content/audio/music.json', 'utf8')));
const sfx = SfxSchema.parse(JSON.parse(readFileSync('content/audio/sfx.json', 'utf8')));
const walk = (dir: string): string[] => readdirSync(dir).flatMap((f) => (statSync(join(dir, f)).isDirectory() ? walk(join(dir, f)) : [join(dir, f)]));
const source = walk('src')
  .filter((f) => f.endsWith('.ts'))
  .map((f) => readFileSync(f, 'utf8'))
  .join('\n');

describe('the score', () => {
  it('reads notes: A4 is 440 Hz, an octave doubles, sharps sit between', () => {
    expect(noteFreq('A4')).toBeCloseTo(440);
    expect(noteFreq('A5')).toBeCloseTo(880);
    expect(noteFreq('C4')).toBeCloseTo(261.63, 1);
    expect(noteFreq('C#4')! > noteFreq('C4')! && noteFreq('C#4')! < noteFreq('D4')!).toBe(true);
    expect(noteFreq('H4')).toBeUndefined();
  });

  it('a held note lasts its steps, a rest is silent, drums are hits', () => {
    const score = parseTrack({
      bpm: 120,
      channels: [
        { wave: 'square', gain: 0.1, notes: 'C4 - - . | E4 . G4 -' },
        { wave: 'drums', gain: 0.1, notes: 'k . s . | h h . .' },
      ],
    });
    expect(score.stepSec).toBeCloseTo(0.25);
    expect(score.length).toBe(8);
    const melody = score.events.filter((e) => e.channel === 0);
    expect(melody.map((e) => [e.step, e.steps])).toEqual([
      [0, 3],
      [4, 1],
      [6, 2],
    ]);
    expect(score.events.filter((e) => e.drum).map((e) => e.drum)).toEqual(['k', 's', 'h', 'h']);
  });
});

describe('the music', () => {
  for (const [name, track] of Object.entries(music)) {
    it(`${name}: only notes, holds, rests and drums; every channel as long as the others, whole bars`, () => {
      expect(badTokens(track)).toEqual([]);
      const lengths = track.channels.map((c) => tokens(c.notes).length);
      expect(new Set(lengths).size, name).toBe(1);
      expect(lengths[0]! % 8, name).toBe(0);
      expect(parseTrack(track).events.length).toBeGreaterThan(0);
    });
  }

  it('every kitchen has a tune, and every tune the game asks for exists', () => {
    for (const file of readdirSync('content/levels')) {
      const level = LevelSchema.parse(JSON.parse(readFileSync(`content/levels/${file}`, 'utf8')));
      expect(level.music && music[level.music], file).toBeTruthy();
    }
    for (const m of source.matchAll(/audio\.music\('([\w-]+)'\)/g)) expect(music[m[1]!], m[1]).toBeDefined();
  });
});

describe('the sound effects', () => {
  it('every effect the game plays exists', () => {
    const used = new Set<string>();
    for (const m of source.matchAll(/audio\.sfx\('([\w-]+)'\)/g)) used.add(m[1]!);
    // the event tables of the kitchen: 'event': 'sound'
    const tables = source.slice(source.indexOf('const KITCHEN_SOUNDS'), source.indexOf('const ORDER_SOUNDS') + 600);
    for (const m of tables.matchAll(/: '([\w-]+)',/g)) used.add(m[1]!);
    for (const name of used) expect(sfx[name], name).toBeDefined();
    expect(used.size).toBeGreaterThan(15);
  });
});
