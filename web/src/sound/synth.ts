/**
 * Every sound of the carriage, worked out from nothing but numbers: struck clay, sliding paper, steam and rails.
 * Nothing is recorded and nothing is loaded. The same name always gives the same samples, so tests can check them.
 */
export const RATE = 44_100;
const TAU = Math.PI * 2;

type Samples = Float32Array<ArrayBuffer>;
/** A tone that dies away: how high in Hz, how strong, and after how many seconds it has faded to a third. */
type Mode = readonly [hz: number, strength: number, fade: number];

/** Chance that comes out the same every time. */
function dice(seed: number): () => number {
  let s = Math.imul(seed + 1, 0x9e3779b1) >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const silence = (seconds: number): Samples => new Float32Array(Math.ceil(seconds * RATE));
const smooth = (t: number): number => { const k = Math.min(1, Math.max(0, t)); return k * k * (3 - 2 * k); };

/** Lay one sound over another. */
function lay(into: Samples, x: Samples, at = 0, strength = 1): Samples {
  const from = Math.round(at * RATE);
  for (let i = Math.max(0, -from); i < x.length && from + i < into.length; i++) into[from + i] += x[i] * strength;
  return into;
}

/** Something solid being hit. Every hit is a little different in pitch, as real ones are. */
function strike(into: Samples, at: number, modes: readonly Mode[], strength: number, roll?: () => number): void {
  const from = Math.round(at * RATE);
  for (const [hz, loud, fade] of modes) {
    const w = (TAU * hz * (roll ? 1 + (roll() - 0.5) * 0.07 : 1)) / RATE, phase = roll ? roll() * TAU : 0, k = Math.exp(-1 / (fade * RATE)), length = Math.min(into.length - from, fade * 7 * RATE);
    let level = strength * loud;
    for (let i = 0; i < length; i++) {
      if (from + i >= 0) into[from + i] += Math.sin(i * w + phase) * level * Math.min(1, i / 14);
      level *= k;
    }
  }
}

/** Keeps what lies below, around or above a pitch. The pitch may move while the sound goes on. */
function sieve(x: Samples, keep: 'low' | 'band' | 'high', hz: number | ((t: number) => number), narrow = 0.7): Samples {
  const out = new Float32Array(x.length), damp = 1 / narrow;
  let a = 0, b = 0, g = 0;
  for (let i = 0; i < x.length; i++) {
    if (i % 32 === 0) g = Math.tan((Math.PI * Math.min(RATE * 0.45, typeof hz === 'number' ? hz : hz(i / RATE))) / RATE);
    const high = (x[i] - (damp + g) * a - b) / (1 + g * (damp + g)), band = g * high + a, low = g * band + b;
    a = g * high + band; b = g * band + low;
    out[i] = keep === 'low' ? low : keep === 'band' ? band * damp : high;
  }
  return out;
}

/** Air, paper and cloth: noise that swells and fades by `shape`. */
function rush(seconds: number, roll: () => number, shape: (t: number) => number): Samples {
  const x = silence(seconds);
  for (let i = 0; i < x.length; i++) x[i] = (roll() * 2 - 1) * shape(i / RATE);
  return x;
}

/** What the walls send back. `size` makes the echoes longer, up to a valley at night. */
function echo(x: Samples, seconds: number, size: number, strength: number, dull: number): Samples {
  const out = new Float32Array(x.length + Math.ceil(seconds * RATE)), wet = new Float32Array(out.length);
  for (const [i, time] of [0.0297, 0.0371, 0.0411, 0.0437].entries()) {
    const line = new Float32Array(Math.round(time * size * RATE)), back = 10 ** ((-3 * time * size) / seconds);
    let at = 0, held = 0;
    for (let n = 0; n < out.length; n++) {
      const heard = line[at];
      held += (heard - held) * dull;
      line[at] = (x[n] ?? 0) + held * back;
      wet[n] += heard * (i % 2 ? -0.25 : 0.25);
      if (++at === line.length) at = 0;
    }
  }
  for (const time of [0.005, 0.0017]) {
    const line = new Float32Array(Math.round(time * size * RATE));
    for (let n = 0, at = 0; n < wet.length; n++) {
      const heard = line[at], y = heard - 0.7 * wet[n];
      line[at] = wet[n] + 0.7 * y;
      wet[n] = y;
      if (++at === line.length) at = 0;
    }
  }
  for (let n = 0; n < out.length; n++) out[n] = (x[n] ?? 0) + wet[n] * strength;
  return out;
}

/** As loud as it can be without breaking up, starting and ending in silence. */
function done(x: Samples, end = 0.02): Samples {
  let most = 0;
  for (const v of x) most = Math.max(most, Math.abs(v));
  const tail = Math.round(end * RATE), scale = most ? 0.98 / most : 0;
  for (let i = 0; i < x.length; i++) x[i] *= scale * Math.min(1, i / 24, (x.length - 1 - i) / tail);
  return x;
}

/** Joins the end to the start, for sounds that go on for as long as the train does. */
function ring(x: Samples, overlap: number): Samples {
  const n = Math.round(overlap * RATE), out = x.slice(0, x.length - n);
  for (let i = 0; i < n; i++) { const k = i / n; out[i] = out[i] * Math.sqrt(k) + x[out.length + i] * Math.sqrt(1 - k); }
  let most = 0;
  for (const v of out) most = Math.max(most, Math.abs(v));
  return out.map((v) => (v * 0.98) / most);
}

// ---------------------------------------------------------------- chips

const CLAY: readonly Mode[] = [[1750, 0.3, 0.011], [3250, 0.8, 0.013], [5150, 1, 0.01], [7300, 0.55, 0.007], [9700, 0.25, 0.004]];

/** One chip landing on another. It nearly always bounces once. */
function click(into: Samples, at: number, strength: number, roll: () => number): void {
  strike(into, at, CLAY, strength, roll);
  if (roll() < 0.75) strike(into, at + 0.012 + roll() * 0.014, CLAY, strength * (0.2 + roll() * 0.25), roll);
}

/** Chips pushed over the felt: they whisper on the way and clatter as they come together at `lands`. */
function pushed(count: number, lands: number, seed: number): Samples {
  const roll = dice(seed), x = silence(lands + 0.3);
  lay(x, sieve(rush(lands + 0.1, roll, (t) => smooth(t / 0.08) * (1 - smooth((t - lands + 0.08) / 0.16))), 'band', 1500, 0.8), 0, 0.22);
  for (let i = 0; i < count; i++) {
    // A few knock together on the way. Most arrive at the end, one after the other.
    const late = roll() < 0.68;
    click(x, late ? lands - 0.05 + roll() ** 1.6 * Math.min(0.2, 0.06 + count * 0.008) : 0.05 + roll() * (lands - 0.1), late ? 0.5 + roll() * 0.5 : 0.14 + roll() * 0.26, roll);
  }
  return done(x);
}

/** A player running the top of a stack through its fingers. */
function riffle(): Samples {
  const roll = dice(31), x = silence(1.1);
  for (const [from, chips] of [[0.02, 6], [0.56, 6]] as const) {
    let at = from;
    for (let i = 0; i < chips; i++) { click(x, at, 0.45 + roll() * 0.3 + (i === chips - 1 ? 0.25 : 0), roll); at += 0.058 - i * 0.005 + roll() * 0.008; }
  }
  return done(x);
}

/** The dealer button: thicker than a chip, and it wobbles until it lies flat. */
function puck(): Samples {
  const roll = dice(41), x = silence(0.4), modes: Mode[] = [[165, 0.7, 0.03], [920, 0.8, 0.017], [1680, 0.7, 0.014], [2900, 0.35, 0.008]];
  let at = 0.004, gap = 0.075, strength = 1;
  while (gap > 0.012) { strike(x, at, modes, strength, roll); at += gap; gap *= 0.62; strength *= 0.52; }
  return done(x);
}

// ---------------------------------------------------------------- cards

/** A card shooting off the deck. */
const flick = (seed: number): Samples => {
  const roll = dice(seed);
  return done(sieve(sieve(rush(0.16, roll, (t) => smooth(t / 0.018) * Math.exp(-t / 0.036)), 'band', (t) => 2300 + 3600 * smooth(t / 0.07), 0.9), 'high', 700));
};

/** A card coming down on the felt. */
const pat = (seed: number): Samples => {
  const roll = dice(seed), x = silence(0.14);
  lay(x, sieve(rush(0.1, roll, (t) => Math.exp(-t / 0.011)), 'low', 1700), 0, 1.4);
  strike(x, 0, [[150, 0.5, 0.018]], 1, roll);
  return done(x);
};

/** A card set down on the wooden rail. */
const tock = (seed: number): Samples => {
  const roll = dice(seed), x = silence(0.2);
  strike(x, 0.002, [[410, 0.8, 0.02], [960, 0.65, 0.014], [1720, 0.4, 0.009], [2650, 0.2, 0.006]], 1, roll);
  lay(x, sieve(rush(0.05, roll, (t) => Math.exp(-t / 0.005)), 'band', 3000), 0, 0.8);
  return done(x);
};

/** Paper over cloth, for as long as `shape` lasts. `edges` is how much the cards flutter against each other. */
function paper(seconds: number, seed: number, edges: number, shape: (t: number) => number): Samples {
  const roll = dice(seed), x = rush(seconds, roll, shape);
  for (let i = 0; i < x.length; i++) { const t = i / RATE; x[i] *= 1 - edges + edges * Math.abs(Math.sin(Math.PI * (24 * t + 30 * t * t))) ** 6 * 2; }
  return done(sieve(sieve(x, 'band', 3100, 0.6), 'high', 500));
}

// ---------------------------------------------------------------- people

/** A fingertip on a padded table. */
function tap(): Samples {
  const roll = dice(51), x = silence(0.26);
  for (let i = 0, phase = 0; i < x.length; i++) { const t = i / RATE; phase += (TAU * (92 + 60 * Math.exp(-t / 0.012))) / RATE; x[i] = Math.sin(phase) * Math.exp(-t / 0.036) * Math.min(1, i / 20); }
  strike(x, 0, [[245, 0.35, 0.026], [410, 0.22, 0.016], [730, 0.1, 0.009]], 1);
  lay(x, sieve(rush(0.03, roll, (t) => Math.exp(-t / 0.004)), 'low', 2400), 0, 0.9);
  return done(x);
}

/** A sleeve moving through the air. */
const cloth = (seconds: number, seed: number): Samples => done(sieve(rush(seconds, dice(seed), (t) => smooth(t / (seconds * 0.4)) * (1 - smooth((t - seconds * 0.4) / (seconds * 0.6)))), 'band', (t) => 900 + 900 * Math.sin((Math.PI * t) / seconds), 0.6));

/** Somebody settling into an old armchair: upholstery, and the wood below it. */
function chair(): Samples {
  const roll = dice(61), x = silence(0.95);
  lay(x, sieve(rush(0.8, roll, (t) => smooth(t / 0.25) * (1 - smooth((t - 0.3) / 0.5))), 'low', 850), 0.05, 0.9);
  for (let at = 0.16; at < 0.72; at += 0.035 + roll() * 0.075) strike(x, at, [[520, 0.5, 0.014], [870, 0.6, 0.012], [1430, 0.3, 0.008]], 0.12 + roll() * 0.2, roll);
  return done(x);
}

// ---------------------------------------------------------------- big moments

/** A low drum, felt more than heard. */
function drum(): Samples {
  const x = silence(1.5), roll = dice(71);
  strike(x, 0, [[73.4, 1, 0.3], [110, 0.5, 0.26], [146.8, 0.34, 0.2], [183, 0.2, 0.15], [294, 0.1, 0.08]], 1);
  lay(x, sieve(rush(0.12, roll, (t) => Math.exp(-t / 0.02)), 'low', 520), 0, 0.7);
  return done(x, 0.4);
}

/** Bars of metal over pipes, struck softly. Notes in Hz, one after the other. */
function bars(notes: readonly number[], gap: number, fade: number, seconds: number): Samples {
  const x = silence(seconds);
  notes.forEach((hz, i) => strike(x, i * gap, [[hz, 1, fade], [hz * 1.003, 0.35, fade * 0.8], [hz * 4, 0.2, fade * 0.18], [hz * 9.9, 0.05, 0.03]], 0.7 + 0.3 * (i / notes.length)));
  for (let i = 0; i < x.length; i++) { const t = i / RATE; x[i] *= (0.86 + 0.14 * Math.cos(TAU * 5.2 * t)) * (1 - smooth((t - seconds * 0.55) / (seconds * 0.45))); }
  return done(echo(x, 1.1, 1, 0.4, 0.5), 0.3);
}

/** The emergency bell, over a chord that means trouble. */
function alarm(): Samples {
  const x = silence(2.1), roll = dice(81);
  const bell: Mode[] = [[1244, 1, 0.16], [2010, 0.55, 0.11], [3320, 0.5, 0.075], [4790, 0.24, 0.04]];
  for (let at = 0.05; at < 1.25; at += 1 / 21) strike(x, at, bell, 0.32 + 0.08 * roll());
  const low = silence(1.6);
  for (const hz of [110, 130.8, 155.6, 220]) for (let n = 1; n < 9; n++) {
    const w = (TAU * hz * n) / RATE;
    for (let i = 0; i < low.length; i++) { const t = i / RATE; low[i] += (Math.sin(i * w) / n) * smooth(t / 0.025) * Math.exp(-t / 0.42) * (1 - smooth((t - 1) / 0.6)); }
  }
  lay(x, sieve(low, 'low', (t) => 280 + 1100 * Math.exp(-t / 0.2)), 0, 0.55);
  return done(echo(x, 0.7, 0.8, 0.25, 0.5), 0.15);
}

/** A steam whistle somewhere up ahead, and the valley that answers it. */
function whistle(blasts: readonly (readonly [at: number, length: number])[]): Samples {
  const last = blasts.at(-1)!, x = silence(last[0] + last[1] + 0.4), roll = dice(91);
  for (const [at, length] of blasts) {
    const blow = (t: number) => smooth(t / 0.13) * (1 - smooth((t - length) / 0.22)), one = silence(length + 0.25);
    [311.1, 370, 466.2, 554.4].forEach((hz, k) => {
      for (let i = 0, phase = k; i < one.length; i++) {
        // It rises into its note as the steam builds up, and sinks when the valve is let go.
        const t = i / RATE, bend = 1 - 0.055 * Math.exp(-t / 0.07) - 0.06 * smooth((t - length + 0.05) / 0.3) + 0.0025 * Math.sin(TAU * 5.4 * t + k);
        phase += (TAU * hz * bend) / RATE;
        one[i] += (Math.sin(phase) + 0.28 * Math.sin(phase * 2 + 1) + 0.1 * Math.sin(phase * 3)) * blow(t) * (1 - k * 0.1);
      }
    });
    lay(one, sieve(rush(length + 0.25, roll, blow), 'band', 1500, 0.8), 0, 0.5);
    lay(x, one, at);
  }
  return done(echo(sieve(x, 'low', 1500), 2.4, 2.3, 0.75, 0.35), 0.6);
}

/** A machine that is switched off for good: a click, and everything inside it runs down. */
function shutdown(): Samples {
  const x = silence(2), roll = dice(101);
  for (let i = 0, phase = 0; i < x.length; i++) {
    const t = i / RATE, hz = 34 + 330 * Math.exp(-t / 0.5);
    phase += (TAU * hz) / RATE;
    x[i] = (Math.sin(phase) + 0.45 * Math.sin(phase * 2) + 0.22 * Math.sin(phase * 3 + 0.5) + 0.12 * Math.sin(phase * 5)) * smooth(t / 0.03) * Math.exp(-t / 0.75) * (1 + 0.25 * Math.sin(phase / 6));
  }
  const y = sieve(x, 'low', (t) => 260 + 1900 * Math.exp(-t / 0.45));
  strike(y, 0, [[1900, 0.6, 0.005], [3400, 0.5, 0.004], [620, 0.5, 0.01]], 1.4, roll);
  return done(y, 0.4);
}

/** An enamel sign let down on its chains. */
function sign(): Samples {
  const x = silence(0.8), roll = dice(111);
  for (let i = 0; i < 9; i++) strike(x, 0.01 + i * 0.026 + roll() * 0.014, [[4300, 0.5, 0.012], [6700, 0.6, 0.009]], 0.1 + roll() * 0.16, roll);
  strike(x, 0.27, [[587, 0.7, 0.13], [1043, 0.55, 0.1], [1790, 0.35, 0.06], [2870, 0.2, 0.035]], 0.6);
  return done(x, 0.1);
}

// ---------------------------------------------------------------- the train

/** Seconds between two joints in the rails, and how many of them there are before the wheels sound the same again. */
const JOINT = 1.28, JOINTS = 8;
const WHEEL: readonly Mode[] = [[62, 1, 0.06], [94, 0.8, 0.05], [178, 0.7, 0.045], [290, 0.6, 0.034], [610, 0.3, 0.02], [1180, 0.14, 0.012]];

/** Wheels over rail joints as they come through the floor of a dining car: da-dum, da-dum. */
function train(): Samples {
  const roll = dice(121), overlap = 1.5, length = JOINT * JOINTS + overlap, hum = rush(length, roll, () => 1);
  // The deep roll of the wheels, the hiss of air along the roof, and a slow breath in both.
  const x = sieve(sieve(hum, 'low', 95, 0.6), 'high', 28), air = sieve(hum, 'band', 420, 0.5);
  for (let i = 0; i < x.length; i++) { const t = i / RATE; x[i] = x[i] * 1.7 * (1 + 0.18 * Math.sin((TAU * t * 2) / (JOINT * JOINTS))) + air[i] * 0.05 * (1 + 0.3 * Math.sin((TAU * t * 3) / (JOINT * JOINTS))); }
  const loop = ring(x, overlap), beats = silence(JOINT * JOINTS + 0.5);
  for (let n = 0; n < JOINTS; n++) {
    // The two axles of the near bogie, then those of the far one.
    for (const [late, strength] of [[0, 1], [0.155, 0.82], [0.6, 0.42], [0.755, 0.36]] as const) strike(beats, 0.05 + n * JOINT + late + (roll() - 0.5) * 0.008, WHEEL, strength * (0.85 + roll() * 0.3), roll);
  }
  // Whatever rings on past the end belongs to the start.
  for (let i = 0; i < beats.length; i++) loop[i % loop.length] += beats[i] * 0.62;
  let most = 0;
  for (const v of loop) most = Math.max(most, Math.abs(v));
  return loop.map((v) => (v * 0.98) / most);
}

/** The same train between two walls of stone. */
function tunnel(): Samples {
  const roll = dice(131), x = rush(5, roll, () => 1), low = sieve(x, 'band', 210, 0.5), high = sieve(x, 'band', 900, 0.6);
  for (let i = 0; i < x.length; i++) { const t = i / RATE; x[i] = low[i] * (1 + 0.25 * Math.sin((TAU * t * 3) / 4)) + high[i] * 0.4 * (1 + 0.35 * Math.sin((TAU * t * 6) / 4 + 1)); }
  return ring(x, 1);
}

/** Running over a set of points: every wheel finds its own gap. */
function points(): Samples {
  const x = silence(1.3), roll = dice(141);
  for (let i = 0; i < 9; i++) strike(x, 0.01 + i * 0.1 + roll() * 0.05, WHEEL.map(([hz, loud, fade]): Mode => [hz * 1.25, loud * (hz > 200 ? 2 : 0.8), fade]), (1 - i * 0.085) * (0.55 + roll() * 0.45), roll);
  return done(x, 0.1);
}

/** What a small room full of wood and velvet does to every sound in it. Played by the browser, not by itself. */
export function carriage(side: number): Samples {
  const roll = dice(151 + side), x = sieve(rush(0.32, roll, (t) => (t < 0.004 ? 0 : Math.exp(-t / 0.055))), 'low', (t) => 5200 * Math.exp(-t / 0.11) + 500);
  for (const [at, strength] of [[0.0061, 0.8], [0.0093, 0.6], [0.0137, 0.5], [0.0192, 0.35]] as const) x[Math.round((at + side * 0.0011) * RATE)] += strength;
  return x;
}

/** All of them by name. Those in a list are the same thing happening again, and never twice in the same way. */
export const SOUNDS = {
  chipsFew: [() => pushed(3, 0.44, 1), () => pushed(3, 0.44, 2), () => pushed(4, 0.44, 3)],
  chipsSome: [() => pushed(9, 0.46, 4), () => pushed(10, 0.46, 5)],
  chipsMany: [() => pushed(26, 0.5, 6)],
  rake: [() => pushed(16, 0.62, 7), () => pushed(18, 0.62, 8)],
  riffle: [riffle],
  puck: [puck],
  flick: [() => flick(11), () => flick(12), () => flick(13)],
  pat: [() => pat(14), () => pat(15), () => pat(16)],
  tock: [() => tock(17), () => tock(18), () => tock(19)],
  gather: [() => paper(0.5, 21, 0.7, (t) => smooth(t / 0.08) * (1 - smooth((t - 0.25) / 0.24)))],
  fold: [() => paper(0.42, 22, 0.25, (t) => smooth(t / 0.03) * Math.exp(-t / 0.13))],
  lift: [() => paper(0.2, 23, 0.1, (t) => smooth(t / 0.03) * Math.exp(-t / 0.05))],
  tap: [tap],
  sleeve: [() => cloth(0.42, 24)],
  chair: [chair],
  drum: [drum],
  chime: [() => bars([392, 587.3], 0.13, 0.5, 2)],
  fanfare: [() => bars([261.6, 329.6, 392, 440, 587.3, 784], 0.12, 1, 4)],
  alarm: [alarm],
  whistle: [() => whistle([[0, 1.3]])],
  farewell: [() => whistle([[0, 0.5], [0.85, 1.7]])],
  shutdown: [shutdown],
  sign: [sign],
  points: [points],
  train: [train],
  tunnel: [tunnel],
} satisfies Record<string, (() => Samples)[]>;
export type SoundName = keyof typeof SOUNDS;
