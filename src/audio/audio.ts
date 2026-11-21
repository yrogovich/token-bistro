import musicData from '@content/audio/music.json';
import sfxData from '@content/audio/sfx.json';
import { parseTrack, type Drum, type Score, type TrackDef, type Wave } from './score';

/**
 * Sound and music, synthesised in the browser (Web Audio): square and triangle voices, noise for
 * drums and kitchen noises. No audio files: the music is notes in content/audio/music.json, the
 * effects are short recipes in content/audio/sfx.json. The browser only lets sound start after the
 * player's first key or click, so the context is made then; a track asked for before that starts then.
 */

export interface SfxNote {
  /** Hz; for noise, the centre of its band */
  f: number;
  /** glides to this by the end of the note */
  to?: number;
  dur: number;
}
export interface SfxDef {
  wave: Exclude<Wave, 'drums'> | 'noise';
  notes: SfxNote[];
  gain: number;
  /** fades out over the whole note instead of holding (bells, dings) */
  decay?: boolean;
}

const TRACKS = musicData as Record<string, TrackDef>;
const SFX = sfxData as Record<string, SfxDef>;

const LEVELS = { master: 0.9, music: 0.5, sfx: 0.9, ducked: 0.35 };
/** how far ahead notes are scheduled, and how often the scheduler looks */
const AHEAD_SEC = 0.3;
const TICK_MS = 60;

class Sound {
  private ctx?: AudioContext;
  private master?: GainNode;
  private musicBus?: GainNode;
  private sfxBus?: GainNode;
  private noise?: AudioBuffer;
  private soundOn = true;
  private musicOn = true;
  private ducked = false;
  /** the track asked for, playing or waiting for the first gesture */
  private wanted: string | null = null;
  private playing?: { name: string; score: Score; byStep: Map<number, Score['events']>; voices: TrackDef['channels']; start: number; next: number; timer: number; bus: GainNode };

  /** Sound can start after the first key or click anywhere. */
  listen(): void {
    const wake = (): void => {
      this.ensure();
      const start = (): void => {
        if (this.wanted && !this.playing) this.music(this.wanted);
      };
      start();
      // a context that wakes up later starts the tune then
      void this.ctx?.resume().then(start);
    };
    window.addEventListener('pointerdown', wake);
    window.addEventListener('keydown', wake);
  }

  setSound(on: boolean): void {
    this.soundOn = on;
    if (this.sfxBus && this.ctx) this.sfxBus.gain.setTargetAtTime(on ? LEVELS.sfx : 0, this.ctx.currentTime, 0.02);
  }

  setMusic(on: boolean): void {
    this.musicOn = on;
    this.applyMusicLevel();
    if (on && this.wanted && !this.playing) this.music(this.wanted);
  }

  /** Quieter music behind a menu. */
  duck(on: boolean): void {
    this.ducked = on;
    this.applyMusicLevel();
  }

  /** Play a track in a loop (the same one keeps playing); null stops the music. */
  music(name: string | null): void {
    if (name !== null && !TRACKS[name]) return;
    this.wanted = name;
    if (this.playing?.name === name) return;
    this.stopMusic();
    const ctx = this.ctx;
    if (!name || !ctx || ctx.state !== 'running' || !this.musicBus) return;
    const def = TRACKS[name]!;
    const score = parseTrack(def);
    const byStep = new Map<number, Score['events']>();
    for (const e of score.events) byStep.set(e.step, [...(byStep.get(e.step) ?? []), e]);
    // each track has its own gain, so the old one can fade while the new one starts
    const bus = ctx.createGain();
    bus.gain.value = 0;
    bus.gain.setTargetAtTime(1, ctx.currentTime, 0.15);
    bus.connect(this.musicBus);
    const start = ctx.currentTime + 0.1;
    const play = { name, score, byStep, voices: def.channels, start, next: 0, timer: 0, bus };
    play.timer = window.setInterval(() => this.schedule(play), TICK_MS);
    this.playing = play;
    this.schedule(play);
  }

  /** A short effect by name (content/audio/sfx.json). Silent until sound is allowed and while it is off. */
  sfx(name: string): void {
    const def = SFX[name];
    const ctx = this.ctx;
    if (!def || !ctx || !this.soundOn || ctx.state !== 'running' || !this.sfxBus) return;
    let t = ctx.currentTime + 0.005;
    for (const n of def.notes) {
      this.voice(def.wave, n.f, n.to, t, n.dur, def.gain, this.sfxBus, def.decay ?? false);
      t += n.dur;
    }
  }

  // --- inside ---------------------------------------------------------------

  private ensure(): void {
    if (this.ctx) return;
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.master.gain.value = LEVELS.master;
    this.master.connect(ctx.destination);
    this.musicBus = ctx.createGain();
    this.musicBus.connect(this.master);
    this.sfxBus = ctx.createGain();
    this.sfxBus.gain.value = this.soundOn ? LEVELS.sfx : 0;
    this.sfxBus.connect(this.master);
    this.applyMusicLevel();
    // a second of white noise, reused by every drum and kitchen noise
    const noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const d = noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    this.noise = noise;
  }

  private applyMusicLevel(): void {
    if (!this.musicBus || !this.ctx) return;
    const level = this.musicOn ? LEVELS.music * (this.ducked ? LEVELS.ducked : 1) : 0;
    this.musicBus.gain.setTargetAtTime(level, this.ctx.currentTime, 0.1);
  }

  private stopMusic(): void {
    const p = this.playing;
    if (!p) return;
    window.clearInterval(p.timer);
    if (this.ctx) {
      p.bus.gain.setTargetAtTime(0, this.ctx.currentTime, 0.12);
      window.setTimeout(() => p.bus.disconnect(), 1000);
    }
    this.playing = undefined;
  }

  /** Every note of the loop that starts within the next AHEAD_SEC. */
  private schedule(p: NonNullable<Sound['playing']>): void {
    const ctx = this.ctx;
    if (!ctx || this.playing !== p) return;
    const { stepSec, length } = p.score;
    while (p.start + p.next * stepSec < ctx.currentTime + AHEAD_SEC) {
      const at = p.start + p.next * stepSec;
      for (const e of p.byStep.get(p.next % length) ?? []) {
        const voice = p.voices[e.channel]!;
        if (e.drum) this.drum(e.drum, at, voice.gain, p.bus);
        else if (e.freq) this.voice(voice.wave as Exclude<Wave, 'drums'>, e.freq, undefined, at, e.steps * stepSec * 0.92, voice.gain, p.bus, false);
      }
      p.next++;
    }
  }

  private voice(wave: SfxDef['wave'], f: number, to: number | undefined, at: number, dur: number, gain: number, out: AudioNode, decay: boolean): void {
    const ctx = this.ctx!;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, at);
    g.gain.linearRampToValueAtTime(gain, at + 0.005);
    if (decay) g.gain.exponentialRampToValueAtTime(0.0005, at + dur);
    else {
      g.gain.setValueAtTime(gain, Math.max(at + 0.005, at + dur - Math.min(0.06, dur * 0.3)));
      g.gain.linearRampToValueAtTime(0, at + dur);
    }
    g.connect(out);
    if (wave === 'noise') {
      const src = ctx.createBufferSource();
      src.buffer = this.noise!;
      const band = ctx.createBiquadFilter();
      band.type = 'bandpass';
      band.Q.value = 1.2;
      band.frequency.setValueAtTime(f, at);
      if (to) band.frequency.exponentialRampToValueAtTime(to, at + dur);
      src.connect(band).connect(g);
      src.start(at, Math.random() * 0.5);
      src.stop(at + dur + 0.02);
      return;
    }
    const osc = ctx.createOscillator();
    osc.type = wave;
    osc.frequency.setValueAtTime(f, at);
    if (to) osc.frequency.exponentialRampToValueAtTime(to, at + dur);
    osc.connect(g);
    osc.start(at);
    osc.stop(at + dur + 0.02);
  }

  private drum(kind: Drum, at: number, gain: number, out: AudioNode): void {
    if (kind === 'k') return this.voice('sine', 150, 45, at, 0.13, gain * 1.6, out, true);
    const ctx = this.ctx!;
    const src = ctx.createBufferSource();
    src.buffer = this.noise!;
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = kind === 'h' ? 7000 : 1500;
    const g = ctx.createGain();
    const len = kind === 'h' ? 0.03 : 0.09;
    g.gain.setValueAtTime(gain * (kind === 'h' ? 0.6 : 1), at);
    g.gain.exponentialRampToValueAtTime(0.0005, at + len);
    src.connect(hp).connect(g).connect(out);
    src.start(at, Math.random() * 0.5);
    src.stop(at + len + 0.02);
  }
}

export const audio = new Sound();

// Dev-only handle for checking the sound from the console.
if (import.meta.env.DEV) (window as unknown as { __audio?: Sound }).__audio = audio;
