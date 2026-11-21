/**
 * Music as data (content/audio/music.json): each track is a few channels written as steps of an
 * eighth note. A step is a note (C4, F#5, A#3), "-" to hold the one before, "." for silence; a drum
 * channel uses k (kick), s (snare), h (hi-hat). "|" between bars is only for reading.
 * Pure: turns a track into timed events the audio engine schedules. No Web Audio here.
 */

export type Wave = 'square' | 'triangle' | 'sine' | 'sawtooth' | 'drums';

export interface ChannelDef {
  wave: Wave;
  /** 0..1, before the music volume */
  gain: number;
  notes: string;
}

export interface TrackDef {
  /** quarter notes per minute; a step is an eighth */
  bpm: number;
  channels: ChannelDef[];
}

export type Drum = 'k' | 's' | 'h';

export interface NoteEvent {
  channel: number;
  /** the step it starts on */
  step: number;
  /** how many steps it lasts (held with "-") */
  steps: number;
  /** Hz; absent for a drum */
  freq?: number;
  drum?: Drum;
}

export interface Score {
  stepSec: number;
  /** steps in the loop */
  length: number;
  events: NoteEvent[];
}

const NAMES: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

/** "A4" -> 440, "C#5", "A#3"; undefined for anything that is not a note. */
export function noteFreq(token: string): number | undefined {
  const m = /^([A-G])(#?)(\d)$/.exec(token);
  if (!m) return undefined;
  const semis = NAMES[m[1]!]! + (m[2] ? 1 : 0) + (Number(m[3]) + 1) * 12;
  return 440 * 2 ** ((semis - 69) / 12);
}

/** The tokens of a channel, bar lines left out. */
export function tokens(notes: string): string[] {
  return notes.split(/\s+/).filter((t) => t && t !== '|');
}

export function parseTrack(def: TrackDef): Score {
  const lists = def.channels.map((c) => tokens(c.notes));
  const length = Math.max(...lists.map((l) => l.length));
  const events: NoteEvent[] = [];
  lists.forEach((list, channel) => {
    const drums = def.channels[channel]!.wave === 'drums';
    list.forEach((tok, step) => {
      if (tok === '.' || tok === '-') return;
      if (drums) {
        if (tok === 'k' || tok === 's' || tok === 'h') events.push({ channel, step, steps: 1, drum: tok });
        return;
      }
      let steps = 1;
      while (list[step + steps] === '-') steps++;
      const freq = noteFreq(tok);
      if (freq !== undefined) events.push({ channel, step, steps, freq });
    });
  });
  return { stepSec: 60 / def.bpm / 2, length, events };
}

/** Anything in a track that is not a note, a hold, a rest or a drum: for the content tests. */
export function badTokens(def: TrackDef): string[] {
  return def.channels.flatMap((c) =>
    tokens(c.notes).filter((t) => t !== '.' && t !== '-' && (c.wave === 'drums' ? !['k', 's', 'h'].includes(t) : noteFreq(t) === undefined)),
  );
}
