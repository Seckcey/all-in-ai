import { darkness, type Timeline } from '../replay/timeline.ts';
import { cuesOf, LEVEL } from './cues.ts';
import { carriage, RATE, type SoundName } from './synth.ts';
import type { Made } from './worker.ts';

/** What the player needs to know about the moment that is on screen. */
export interface Heard {
  timeline: Timeline;
  time: number;
  playing: boolean;
  speed: number;
  peek: boolean;
  emergedAt: number;
  /** Whether the table is on screen. On the other pages the train is only a murmur. */
  near: boolean;
  /** The wheels have just run over a set of points. */
  jolted: boolean;
  /** Somebody is speaking, so everything else steps back. */
  talking: boolean;
}

/** Further than this between two pictures is a jump and not the passing of time. */
const JUMP = 1.2;

/** The echo is the one thing that a browser does not fit to the speed of the sound card by itself. */
function at(rate: number, x: Float32Array<ArrayBuffer>): Float32Array<ArrayBuffer> {
  const step = RATE / rate;
  return new Float32Array(Math.floor((x.length - 1) / step)).map((_, i) => { const n = Math.floor(i * step), k = i * step - n; return (x[n] * (1 - k) + x[n + 1] * k) * step; });
}

/** Plays the sounds of a match along with its picture. */
export class Player {
  private readonly out: GainNode;
  private readonly room: ConvolverNode;
  private readonly train: GainNode;
  private readonly muffle: BiquadFilterNode;
  private readonly tunnel: GainNode;
  private readonly takes = new Map<SoundName, AudioBuffer[]>();
  private readonly turn = new Map<SoundName, number>();
  private readonly set = new Map<AudioParam, number>();
  private line: Timeline | null = null;
  private last = 0;
  private readonly context: AudioContext;

  constructor(context: AudioContext) {
    this.context = context;
    // Whatever comes together at one moment is held below the point where it would break up.
    const limit = new DynamicsCompressorNode(context, { threshold: -9, knee: 6, ratio: 12, attack: 0.002, release: 0.16 });
    this.out = new GainNode(context, { gain: 0 });
    this.out.connect(limit).connect(context.destination);
    this.room = new ConvolverNode(context, { disableNormalization: true });
    const [left, right] = [0, 1].map((side) => at(context.sampleRate, carriage(side))), walls = context.createBuffer(2, left.length, context.sampleRate);
    walls.copyToChannel(left, 0);
    walls.copyToChannel(right, 1);
    this.room.buffer = walls;
    this.room.connect(new GainNode(context, { gain: 0.2 })).connect(this.out);
    this.muffle = new BiquadFilterNode(context, { type: 'lowpass', frequency: 1300, Q: 0.4 });
    this.train = new GainNode(context, { gain: 0 });
    this.tunnel = new GainNode(context, { gain: 0 });
    this.muffle.connect(this.train).connect(this.out);
    this.tunnel.connect(this.out);

    const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = ({ data: { name, takes } }: MessageEvent<Made>) => {
      this.takes.set(name, takes.map((samples) => {
        const buffer = context.createBuffer(1, samples.length, RATE);
        buffer.copyToChannel(samples, 0);
        return buffer;
      }));
      if (name === 'train' || name === 'tunnel') {
        const loop = new AudioBufferSourceNode(context, { buffer: this.takes.get(name)![0], loop: true });
        loop.connect(name === 'train' ? this.muffle : this.tunnel);
        loop.start();
      }
      document.documentElement.dataset.sounds = String(this.takes.size);
    };
  }

  /** Fade in or out. Nothing is ever cut off with a crack. */
  volume(to: number): void { this.glide(this.out.gain, to, 0.12); }

  /** Called once for every picture. */
  follow(now: Heard): void {
    const { timeline, time } = now, found = timeline.at(time);
    const from = this.last, passed = time - from, same = timeline === this.line;
    this.line = timeline;
    this.last = time;
    const dark = found ? darkness(found.beat, found.into, found.beat.index === now.emergedAt) : 0;
    const hush = (now.near ? 1 : 0.35) * (now.playing ? 1 : 0.5) * (now.talking ? 0.45 : 1);
    this.glide(this.train.gain, LEVEL.train * (1 + 0.6 * dark) * hush, 0.1);
    this.glide(this.muffle.frequency, 1300 + 2600 * dark, 0.08);
    this.glide(this.tunnel.gain, LEVEL.tunnel * dark * hush, 0.08);
    if (now.jolted && now.near) this.play('points', { loud: hush });
    if (!same || !found || !now.playing || !now.near || passed <= 0 || passed > JUMP) return;
    for (let beat = timeline.at(from)?.beat; beat && beat.start <= time; beat = timeline.beats[beat.index + 1]) {
      for (const cue of cuesOf(beat, now.peek)) {
        const due = beat.start + cue.at;
        if (due > from && due <= time) this.play(cue.sound, { ...cue, loud: cue.loud * (now.speed > 2 ? 0.6 : 1) * (now.talking ? 0.6 : 1) });
      }
    }
  }

  play(name: SoundName, { loud = 1, side = 0, pitch = 1 }: { loud?: number; side?: number; pitch?: number } = {}): void {
    const takes = this.takes.get(name);
    if (!takes || this.context.state !== 'running') return;
    // The next take each time, and never at quite the same pitch or strength.
    const turn = (this.turn.get(name) ?? -1) + 1;
    this.turn.set(name, turn);
    const vary = Math.sin(turn * 12.9898 + name.length * 4.1);
    const source = new AudioBufferSourceNode(this.context, { buffer: takes[turn % takes.length], playbackRate: pitch * (1 + vary * 0.035) });
    const level = new GainNode(this.context, { gain: LEVEL[name] * loud * (1 + Math.cos(turn * 7.3) * 0.1) }), pan = new StereoPannerNode(this.context, { pan: side });
    source.connect(level).connect(pan);
    pan.connect(this.out);
    pan.connect(this.room);
    source.onended = () => pan.disconnect();
    source.start();
  }

  /** Browsers keep a list of all changes to come, so only real ones go on it. */
  private glide(what: AudioParam, to: number, seconds: number): void {
    const before = this.set.get(what);
    if (before !== undefined && Math.abs(before - to) <= Math.abs(to) * 0.01) return;
    this.set.set(what, to);
    what.setTargetAtTime(to, this.context.currentTime, seconds);
  }
}
