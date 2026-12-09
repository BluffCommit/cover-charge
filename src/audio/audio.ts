// Synthesized audio for night one. No files: every sound is
// built from oscillators and one shared noise buffer, in the jam's manner.
// Buses: club (room bed, music, garble, ducked by Listen) and dry (voices you
// can hear, hands and effects) into one compressor.
import type { Shift } from '../sim/shift';
import type { SimEvent } from '../sim/types';
import type { Scene, SceneEvent } from '../sim/scene';

type Wave = OscillatorType;

/** Small local PRNG so presentation noise is repeatable. */
function mulberry(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hashStr(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

const DUCK_HZ = 400;
const OPEN_HZ = 12000;
const DUCK_GAIN = 0.5; // -6 dB
const ATTACK = 0.12;
const RELEASE = 0.6;

// A soft minor-seventh progression for the pad and the bass pulse.
const CHORDS: number[][] = [
  [55.0, 220.0, 261.63, 329.63],
  [43.65, 174.61, 220.0, 261.63],
  [49.0, 196.0, 246.94, 293.66],
  [41.2, 164.81, 207.65, 246.94],
];
const BPM = 96;

interface Loop {
  src: AudioBufferSourceNode;
  filter: BiquadFilterNode;
  gain: GainNode;
  osc: OscillatorNode | null;
  oscGain: GainNode | null;
}

/** #sfx ids the synth can stand in for with the fluorescent hum. */
const ROOM_TONES: ReadonlySet<string> = new Set(['room_fluorescent_hum']);

export class GameAudio {
  private ac: AudioContext | null = null;
  private master: GainNode | null = null;
  private club: GainNode | null = null;
  private clubLP: BiquadFilterNode | null = null;
  private dry: GainNode | null = null;
  private music: GainNode | null = null;
  private bed: GainNode | null = null;
  private hum: GainNode | null = null;
  private noiseBuf: AudioBuffer | null = null;
  private volume = 0.8;
  private paused = false;
  private rnd = mulberry(1984);

  private ducked = false;
  private pourLoop: Loop | null = null;
  private shakeNext = 0;
  private stepT = 0;
  private step = 0;
  private musicLevel = -1;
  private musicOn = true;
  private wordCount = new Map<string, number>();

  constructor() {}

  /** Create/resume the AudioContext. Called on every pointerdown/keydown; idempotent. */
  unlock(): void {
    try {
      if (this.ac) {
        if (this.ac.state === 'suspended' && !this.paused) void this.ac.resume().catch(() => undefined);
        return;
      }
      const Ctor =
        window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return;
      const ac = new Ctor();
      this.ac = ac;
      const comp = ac.createDynamicsCompressor();
      comp.threshold.value = -18;
      comp.ratio.value = 4;
      comp.connect(ac.destination);
      this.master = ac.createGain();
      this.master.gain.value = this.volume;
      this.master.connect(comp);

      this.clubLP = ac.createBiquadFilter();
      this.clubLP.type = 'lowpass';
      this.clubLP.frequency.value = OPEN_HZ;
      this.club = ac.createGain();
      this.club.gain.value = 1;
      this.clubLP.connect(this.club);
      this.club.connect(this.master);

      this.dry = ac.createGain();
      this.dry.gain.value = 1;
      this.dry.connect(this.master);

      this.music = ac.createGain();
      this.music.gain.value = 0;
      this.music.connect(this.clubLP);

      const len = ac.sampleRate;
      const buf = ac.createBuffer(1, len, ac.sampleRate);
      const d = buf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = this.rnd() * 2 - 1;
      this.noiseBuf = buf;

      // Room bed: looped low-passed noise, a crowd murmur that never stops.
      const bedSrc = ac.createBufferSource();
      bedSrc.buffer = buf;
      bedSrc.loop = true;
      const bedLP = ac.createBiquadFilter();
      bedLP.type = 'lowpass';
      bedLP.frequency.value = 750;
      bedLP.Q.value = 0.5;
      this.bed = ac.createGain();
      this.bed.gain.value = 0;
      bedSrc.connect(bedLP);
      bedLP.connect(this.bed);
      this.bed.connect(this.clubLP);
      bedSrc.start();

      // Fluorescent hum for close (silent until lights up).
      this.hum = ac.createGain();
      this.hum.gain.value = 0;
      this.hum.connect(this.dry);
      for (const [f, v] of [
        [60, 0.5],
        [120, 0.35],
        [180, 0.12],
      ] as const) {
        const o = ac.createOscillator();
        o.type = 'sine';
        o.frequency.value = f;
        const g = ac.createGain();
        g.gain.value = v;
        o.connect(g);
        g.connect(this.hum);
        o.start();
      }
      this.stepT = ac.currentTime + 0.1;
    } catch {
      this.ac = null;
    }
  }

  setPaused(paused: boolean): void {
    this.paused = paused;
    const ac = this.ac;
    if (!ac) return;
    try {
      if (paused) {
        this.stopPour();
        void ac.suspend().catch(() => undefined);
      } else {
        void ac.resume().catch(() => undefined);
        this.stepT = Math.max(this.stepT, ac.currentTime + 0.05);
      }
    } catch {
      /* never throw */
    }
  }

  setVolume(v: number): void {
    this.volume = Math.max(0, Math.min(1, v));
    if (this.master && this.ac) this.master.gain.setTargetAtTime(this.volume, this.ac.currentTime, 0.05);
  }

  // ------------------------------------------------------------------ helpers

  private get t(): number {
    return this.ac?.currentTime ?? 0;
  }

  private tone(f: number, d: number, type: Wave, v: number, dest: AudioNode | null, when = 0, slide = 0): void {
    const ac = this.ac;
    if (!ac || !dest) return;
    const t = when || ac.currentTime;
    const o = ac.createOscillator();
    const g = ac.createGain();
    o.type = type;
    o.frequency.setValueAtTime(f, t);
    if (slide) o.frequency.exponentialRampToValueAtTime(slide, t + d);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(v, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, t + d);
    o.connect(g);
    g.connect(dest);
    o.start(t);
    o.stop(t + d + 0.03);
    o.onended = () => g.disconnect();
  }

  private noise(d: number, v: number, type: BiquadFilterType, f: number, dest: AudioNode | null, when = 0, fEnd = 0, q = 1): void {
    const ac = this.ac;
    if (!ac || !dest || !this.noiseBuf) return;
    const t = when || ac.currentTime;
    const s = ac.createBufferSource();
    s.buffer = this.noiseBuf;
    s.loop = true;
    const b = ac.createBiquadFilter();
    b.type = type;
    b.frequency.setValueAtTime(f, t);
    if (fEnd) b.frequency.exponentialRampToValueAtTime(fEnd, t + d);
    b.Q.value = q;
    const g = ac.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(v, t + 0.005);
    g.gain.exponentialRampToValueAtTime(0.0001, t + d);
    s.connect(b);
    b.connect(g);
    g.connect(dest);
    s.start(t, this.rnd() * 0.5);
    s.stop(t + d + 0.03);
    s.onended = () => {
      b.disconnect();
      g.disconnect();
    };
  }

  // ------------------------------------------------------------------- voices

  private voicePair(sim: Shift, speaker: string): [number, number] {
    const v = sim.night.speakers[speaker]?.voice;
    if (v) return [v[0], v[1]];
    const h = hashStr(speaker);
    const deep = speaker === 'c6';
    const base = deep ? 98 + (h % 12) : 150 + (h % 80);
    const step = 1 + ((h >>> 8) % 4) * 0.06 + 0.06;
    return [base * step, base];
  }

  private word(sim: Shift, e: Extract<SimEvent, { type: 'word_start' }>): void {
    const ac = this.ac;
    if (!ac || !this.dry || !this.clubLP) return;
    const u = sim.utterances.find((x) => x.id === e.utt);
    if (!u) return;
    const [n1, n2] = this.voicePair(sim, u.speaker);
    const n = (this.wordCount.get(u.speaker) ?? 0) + 1;
    this.wordCount.set(u.speaker, n);
    const word = u.words[e.index]?.text ?? '';
    const f = n % 2 ? n1 : n2;
    const next = n % 2 ? n2 : n1;
    const t = ac.currentTime;
    const o = ac.createOscillator();
    o.type = 'sawtooth';
    o.frequency.setValueAtTime(f, t);
    o.frequency.linearRampToValueAtTime(f * 0.5 + next * 0.5, t + 0.22);
    const b = ac.createBiquadFilter();
    const g = ac.createGain();
    if (e.clear) {
      b.type = 'bandpass';
      b.frequency.value = 600 + ((word.charCodeAt(word.length - 1) || 60) * 13) % 900;
      b.Q.value = 3.5;
    } else {
      b.type = 'lowpass';
      b.frequency.value = 500;
      b.Q.value = 0.7;
    }
    const peak = e.clear ? 0.34 : 0.12;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(peak, t + 0.03);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.26);
    o.connect(b);
    b.connect(g);
    g.connect(e.clear ? this.dry : this.clubLP);
    o.start(t);
    o.stop(t + 0.3);
    o.onended = () => {
      b.disconnect();
      g.disconnect();
    };
  }

  // --------------------------------------------------------------------- pour

  private startPour(): void {
    const ac = this.ac;
    if (!ac || !this.dry || !this.noiseBuf) return;
    this.stopPour();
    const t = ac.currentTime;
    const src = ac.createBufferSource();
    src.buffer = this.noiseBuf;
    src.loop = true;
    const filter = ac.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 450;
    filter.Q.value = 2.2;
    const gain = ac.createGain();
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.linearRampToValueAtTime(0.32, t + 0.04);
    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.dry);
    const osc = ac.createOscillator();
    osc.type = 'triangle';
    osc.frequency.value = 220;
    const oscGain = ac.createGain();
    oscGain.gain.setValueAtTime(0.0001, t);
    oscGain.gain.linearRampToValueAtTime(0.035, t + 0.05);
    osc.connect(oscGain);
    oscGain.connect(this.dry);
    src.start(t, this.rnd() * 0.5);
    osc.start(t);
    // The bottle tips: a little glug on the press.
    this.noise(0.08, 0.25, 'bandpass', 900, this.dry, 0, 500, 3);
    this.pourLoop = { src, filter, gain, osc, oscGain };
  }

  private stopPour(): void {
    const l = this.pourLoop;
    const ac = this.ac;
    this.pourLoop = null;
    if (!l || !ac) return;
    const t = ac.currentTime;
    try {
      l.gain.gain.cancelScheduledValues(t);
      l.gain.gain.setTargetAtTime(0.0001, t, 0.025);
      l.src.stop(t + 0.15);
      l.src.onended = () => {
        l.filter.disconnect();
        l.gain.disconnect();
      };
      if (l.osc && l.oscGain) {
        const og = l.oscGain;
        og.gain.cancelScheduledValues(t);
        og.gain.setTargetAtTime(0.0001, t, 0.02);
        l.osc.stop(t + 0.15);
        l.osc.onended = () => og.disconnect();
      }
    } catch {
      /* already stopped */
    }
  }

  private judge(grade: string): void {
    const d = this.dry;
    const t = this.t;
    if (grade === 'perfect') {
      this.tone(1760, 0.5, 'sine', 0.22, d);
      this.tone(2640, 0.42, 'sine', 0.14, d, t + 0.05);
      this.tone(3520, 0.25, 'sine', 0.05, d, t + 0.05);
    } else if (grade === 'good') {
      this.tone(1320, 0.36, 'sine', 0.16, d);
      this.tone(1980, 0.2, 'sine', 0.05, d, t + 0.03);
    } else {
      this.tone(140, 0.32, 'triangle', 0.32, d, 0, 70);
      this.noise(0.18, 0.25, 'lowpass', 300, d);
    }
  }

  // ------------------------------------------------------------------- events

  events(events: readonly SimEvent[], sim: Shift): void {
    if (!this.ac || this.paused) return;
    for (const e of events) {
      try {
        this.event(e, sim);
      } catch {
        /* never throw from audio */
      }
    }
  }

  // -------------------------------------------------------------------- scene

  /** A scene away from the bar (the prologue): voices, the things done, the room's own sound. */
  sceneEvents(events: readonly SceneEvent[], scene: Scene): void {
    if (!this.ac || this.paused) return;
    for (const e of events) {
      try {
        this.sceneEvent(e, scene);
      } catch {
        /* never throw from audio */
      }
    }
  }

  /** The scene is over: its room tone goes with it. */
  sceneEnd(): void {
    if (this.hum && this.ac) this.hum.gain.setTargetAtTime(0, this.ac.currentTime, 0.3);
  }

  private sceneEvent(e: SceneEvent, scene: Scene): void {
    const d = this.dry;
    switch (e.type) {
      case 'word': {
        const u = scene.utterances.find((x) => x.id === e.utt);
        if (u) this.sceneWord(u.speaker, u.words[e.index]?.text ?? '');
        break;
      }
      case 'sfx':
        // Room tones this build can make; any other id is silent until its asset exists.
        if (ROOM_TONES.has(e.id) && this.hum && this.ac) this.hum.gain.setTargetAtTime(0.03, this.ac.currentTime, 0.6);
        break;
      case 'act':
        this.noise(0.22, 0.05, 'bandpass', 1800, d, 0, 700, 0.8);
        break;
      case 'hold':
        if (e.on) this.tone(220, 0.5, 'triangle', 0.04, d, 0, 330);
        break;
      case 'option_pick':
        if (!e.silence) this.tone(520, 0.06, 'square', 0.05, d);
        break;
      case 'refused':
        this.tone(140, 0.12, 'square', 0.05, d);
        break;
      case 'signed':
        this.noise(0.5, 0.07, 'bandpass', 3200, d, 0, 1600, 2);
        break;
      default:
        break;
    }
  }

  private sceneWord(speaker: string, word: string): void {
    const ac = this.ac;
    if (!ac || !this.dry) return;
    const h = hashStr(speaker);
    const base = 120 + (h % 90);
    const step = 1.06 + ((h >>> 8) % 4) * 0.06;
    const n = (this.wordCount.get(speaker) ?? 0) + 1;
    this.wordCount.set(speaker, n);
    const f = n % 2 ? base * step : base;
    const next = n % 2 ? base : base * step;
    const t = ac.currentTime;
    const o = ac.createOscillator();
    o.type = 'sawtooth';
    o.frequency.setValueAtTime(f, t);
    o.frequency.linearRampToValueAtTime(f * 0.5 + next * 0.5, t + 0.22);
    const b = ac.createBiquadFilter();
    b.type = 'bandpass';
    b.frequency.value = 600 + ((word.charCodeAt(word.length - 1) || 60) * 13) % 900;
    b.Q.value = 3.5;
    const g = ac.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.3, t + 0.03);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.26);
    o.connect(b);
    b.connect(g);
    g.connect(this.dry);
    o.start(t);
    o.stop(t + 0.3);
    o.onended = () => {
      b.disconnect();
      g.disconnect();
    };
  }

  private event(e: SimEvent, sim: Shift): void {
    const d = this.dry;
    const club = this.clubLP;
    const t = this.t;
    switch (e.type) {
      case 'word_start':
        this.word(sim, e);
        break;
      case 'pour_start':
        this.startPour();
        break;
      case 'pour_end':
        this.stopPour();
        this.tone(2400, 0.03, 'square', 0.05, d); // the release tick
        if (e.spill) this.noise(0.45, 0.45, 'lowpass', 1400, d, 0, 300);
        this.judge(e.grade);
        break;
      case 'refused':
        if (e.reason === 'listen') {
          this.tone(110, 0.09, 'square', 0.2, d);
          this.tone(70, 0.14, 'sine', 0.4, d, 0, 45);
        } else {
          this.tone(2100, 0.025, 'triangle', 0.06, d);
          this.tone(1600, 0.02, 'triangle', 0.04, d, t + 0.09);
        }
        break;
      case 'method_ready':
        // The tin is ready: ice settles against steel, three falling ticks and a short ring.
        this.noise(0.05, 0.3, 'highpass', 3800, d, t + 0.1);
        this.noise(0.04, 0.22, 'highpass', 4400, d, t + 0.2);
        this.noise(0.03, 0.15, 'highpass', 5000, d, t + 0.28);
        this.tone(1870, 0.28, 'triangle', 0.07, d, t + 0.1);
        break;
      case 'shake_start':
        this.shakeNext = t;
        break;
      case 'shake_end':
        this.noise(0.05, 0.3, 'highpass', 4000, d);
        this.judge(e.grade);
        break;
      case 'shake_abandon':
        this.noise(0.06, 0.18, 'highpass', 3000, d);
        break;
      case 'strain':
        this.noise(0.4, 0.28, 'bandpass', 1500, d, 0, 500, 2);
        break;
      case 'vessel_set':
        if (e.vessel === 'tin') {
          this.tone(620, 0.35, 'square', 0.04, d);
          this.tone(1870, 0.3, 'triangle', 0.08, d);
          this.noise(0.05, 0.2, 'highpass', 3500, d);
        } else {
          this.noise(0.05, 0.3, 'lowpass', 600, d);
          this.tone(180, 0.08, 'sine', 0.2, d);
        }
        for (let i = 0; i < 3; i++) this.tone(2800 + this.rnd() * 1800, 0.07, 'sine', 0.05, d, t + 0.06 + i * 0.05);
        break;
      case 'garnish':
        this.noise(0.03, 0.15, 'highpass', 5000, d);
        this.tone(900, 0.04, 'triangle', 0.05, d);
        break;
      case 'slide':
        this.noise(0.4, 0.3, 'lowpass', 900, d, 0, 250);
        break;
      case 'serve':
        if (e.tip > 0 && !e.byLalo) {
          const n = 2 + Math.min(3, Math.floor(e.tip));
          for (let i = 0; i < n; i++) this.tone(3200 + this.rnd() * 1800, 0.12, 'sine', 0.08, d, t + 0.45 + i * (0.04 + this.rnd() * 0.04));
        }
        break;
      case 'dump':
        this.noise(0.5, 0.35, 'lowpass', 1100, d, 0, 250);
        this.tone(240, 0.1, 'triangle', 0.18, d, t + 0.05);
        break;
      case 'walkout':
        this.noise(0.35, 0.2, 'bandpass', 500, club, 0, 300, 4);
        this.tone(95, 0.25, 'sawtooth', 0.05, club, 0, 70);
        break;
      case 'options':
        if (e.on) this.noise(0.12, 0.08, 'highpass', 3000, d);
        break;
      case 'phase':
        if (e.phase === 'close') {
          this.musicOn = false;
          if (this.music && this.ac) {
            this.music.gain.cancelScheduledValues(t);
            this.music.gain.setTargetAtTime(0, t, 0.05);
          }
          if (this.hum && this.ac) this.hum.gain.setTargetAtTime(0.05, t, 0.4);
          this.tone(2600, 0.03, 'square', 0.04, d, t + 0.1);
          this.tone(2600, 0.03, 'square', 0.03, d, t + 0.32);
          this.noise(0.08, 0.06, 'highpass', 6000, d, t + 0.33);
        }
        break;
      case 'close':
        this.closeSound(e.step);
        break;
      case 'tape_torn':
        this.noise(0.3, 0.22, 'bandpass', 2500, d, 0, 4500, 1.5);
        break;
      default:
        break;
    }
  }

  private closeSound(step: string): void {
    const d = this.dry;
    const t = this.t;
    switch (step) {
      case 'ringing':
        // Keys clatter, then the drawer slides and the bell rings (2.0 s).
        for (let i = 0; i < 9; i++) {
          const at = t + i * 0.13 + this.rnd() * 0.04;
          this.tone(1100 + this.rnd() * 600, 0.03, 'square', 0.06, d, at);
          this.noise(0.03, 0.12, 'bandpass', 2500, d, at, 0, 2);
        }
        this.noise(0.45, 0.3, 'lowpass', 700, d, t + 1.35, 300);
        this.tone(2093, 0.6, 'sine', 0.12, d, t + 1.4);
        this.tone(2637, 0.5, 'sine', 0.06, d, t + 1.4);
        break;
      case 'printing': {
        // Printer buzz, 1.5 s, amplitude-modulated.
        const ac = this.ac;
        if (!ac || !d || !this.noiseBuf) break;
        const s = ac.createBufferSource();
        s.buffer = this.noiseBuf;
        s.loop = true;
        const b = ac.createBiquadFilter();
        b.type = 'bandpass';
        b.frequency.value = 1800;
        b.Q.value = 2;
        const g = ac.createGain();
        g.gain.value = 0;
        const lfo = ac.createOscillator();
        lfo.type = 'square';
        lfo.frequency.value = 30;
        const lg = ac.createGain();
        lg.gain.value = 0.1;
        lfo.connect(lg);
        lg.connect(g.gain);
        s.connect(b);
        b.connect(g);
        g.connect(d);
        s.start(t);
        lfo.start(t);
        s.stop(t + 1.5);
        lfo.stop(t + 1.5);
        s.onended = () => {
          b.disconnect();
          g.disconnect();
          lg.disconnect();
        };
        break;
      }
      case 'counting':
        for (let i = 0; i < 12; i++) this.tone(3000 + this.rnd() * 2500, 0.1, 'sine', 0.06, d, t + i * 0.12 + this.rnd() * 0.04);
        for (let i = 0; i < 3; i++) this.noise(0.1, 0.06, 'highpass', 3000, d, t + 0.2 + i * 0.45);
        break;
      case 'napkin':
        this.noise(0.25, 0.1, 'bandpass', 2000, d, 0, 1200, 1);
        break;
      case 'folding':
        for (let i = 0; i < 3; i++) this.noise(0.12, 0.09, 'highpass', 2500, d, t + i * 0.18);
        break;
      case 'slip':
        this.noise(0.2, 0.1, 'bandpass', 2400, d, 0, 1500, 1);
        break;
      default:
        break;
    }
  }

  // -------------------------------------------------------------------- frame

  frame(sim: Shift): void {
    const ac = this.ac;
    if (!ac || this.paused) return;
    try {
      this.frameInner(sim, ac);
    } catch {
      /* never throw */
    }
  }

  private frameInner(sim: Shift, ac: AudioContext): void {
    const t = ac.currentTime;

    // Listen duck: club low-pass 12 kHz -> 400 Hz and -6 dB.
    const duck = sim.listen !== null;
    if (duck !== this.ducked && this.clubLP && this.club) {
      this.ducked = duck;
      const tc = (duck ? ATTACK : RELEASE) / 3;
      this.clubLP.frequency.cancelScheduledValues(t);
      this.clubLP.frequency.setTargetAtTime(duck ? DUCK_HZ : OPEN_HZ, t, tc);
      this.club.gain.cancelScheduledValues(t);
      this.club.gain.setTargetAtTime(duck ? DUCK_GAIN : 1, t, tc);
    }

    // Pour loop pitch follows the meter.
    const p = sim.pour;
    if (p && !this.pourLoop) this.startPour();
    if (!p && this.pourLoop) this.stopPour();
    if (p && this.pourLoop) {
      const target = Math.max(0.1, p.spec.counts * sim.tuning.pour.countSec);
      const prog = Math.max(0, Math.min(1.4, (sim.now - p.t0) / target));
      const f = 450 + (1900 - 450) * Math.min(1, prog) + (prog > 1 ? (prog - 1) * 600 : 0);
      this.pourLoop.filter.frequency.setTargetAtTime(f, t, 0.03);
      const wobble = 0.26 + 0.06 * Math.sin(t * 23) + 0.04 * (this.rnd() - 0.5);
      this.pourLoop.gain.gain.setTargetAtTime(wobble, t, 0.02);
      this.pourLoop.osc?.frequency.setTargetAtTime(220 + 330 * Math.min(1.3, prog), t, 0.03);
    }

    // Shake: ice rattle in time with the meter (~10 Hz).
    if (sim.shake) {
      if (this.shakeNext < t) this.shakeNext = t;
      while (this.shakeNext < t + 0.1) {
        const at = this.shakeNext;
        this.noise(0.045, 0.22 + this.rnd() * 0.1, 'highpass', 3500 + this.rnd() * 2000, this.dry, at);
        this.tone(1400 + this.rnd() * 900, 0.03, 'triangle', 0.04, this.dry, at);
        this.shakeNext += 0.095 + this.rnd() * 0.015;
      }
    }

    // Music and bed by phase.
    const phase = sim.phase;
    const level = phase === 'card' ? 0 : phase === 'close' ? -1 : phase === 'wave1' || phase === 'wave2' ? 2 : 1;
    if (level !== this.musicLevel && this.music && this.bed) {
      this.musicLevel = level;
      const mg = level === 2 ? 0.2 : level === 1 ? 0.13 : 0;
      this.music.gain.cancelScheduledValues(t);
      this.music.gain.setTargetAtTime(mg, t, level === -1 ? 0.05 : 0.8);
      const bg = level === 0 ? 0.01 : level === 2 ? 0.05 : level === -1 ? 0.015 : 0.035;
      this.bed.gain.setTargetAtTime(bg, t, 0.8);
      if (level !== -1) this.musicOn = true;
      if (this.hum && level !== -1) this.hum.gain.setTargetAtTime(0, t, 0.2);
    }
    if (this.musicOn && level > 0) this.schedule(ac, level);
    else this.stepT = Math.max(this.stepT, t + 0.05);
  }

  /** Lookahead music scheduler: 16th notes at BPM. */
  private schedule(ac: AudioContext, level: number): void {
    const m = this.music;
    if (!m) return;
    const sd = 60 / BPM / 4;
    if (this.stepT < ac.currentTime - 0.2) this.stepT = ac.currentTime + 0.05;
    while (this.stepT < ac.currentTime + 0.15) {
      const at = this.stepT;
      const bar = Math.floor(this.step / 16) % CHORDS.length;
      const s = this.step % 16;
      const c = CHORDS[bar] as number[];
      const root = c[0] ?? 55;
      // Soft pulse: bass on the beat.
      if (s % 4 === 0) this.tone(root, 0.32, 'triangle', 0.5, m, at);
      if (s % 8 === 0) this.tone(90, 0.18, 'sine', 0.55, m, at, 45);
      // Pad chord at the bar.
      if (s === 0) for (let i = 1; i < 4; i++) this.tone(c[i] ?? 220, sd * 15, 'triangle', 0.06, m, at);
      if (level >= 2) {
        // One layer up: a shaker tick and the off-beat bass.
        if (s % 2 === 1) this.noise(0.035, 0.09, 'highpass', 7000, m, at);
        if (s % 4 === 2) this.tone(root * 2, 0.14, 'triangle', 0.22, m, at);
        if (s === 4 || s === 12) this.noise(0.15, 0.16, 'bandpass', 1800, m, at);
      }
      this.stepT += sd;
      this.step++;
    }
  }
}
