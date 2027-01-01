import * as THREE from 'three';
import { SLIP_SECONDS, type Gesture, type Seat } from '../../../shared/protocol.ts';
import { isRight } from '../../../shared/marks.ts';
import { actsAt, GESTURE_SECONDS, type Beat, type Table } from '../replay/timeline.ts';
import { mixPose, type Hand, type Pose } from './actor.ts';
import { TABLE_Y, type Layout } from './room.ts';

type V = THREE.Vector3;
const clamp = THREE.MathUtils.clamp;
export const ease = (t: number): number => { const k = clamp(t, 0, 1); return k * k * (3 - 2 * k); };
/** Rises from 0 to 1 between a and b, and falls back between c and d. */
const bump = (t: number, a: number, b: number, c: number, d: number): number => ease((t - a) / (b - a)) * (1 - ease((t - c) / (d - c)));

/** What the hands are doing to the cards and chips, so props move with the body. */
export interface Performance {
  pose: Pose;
  /** 0: hole cards lie on the table. 1: held up in front of the player. */
  lift: number;
  /** How busily the player is riffling their chips, 0 to 1, and how far into it they are. */
  riffle: number;
  /** Strength of a finger landing on the felt right now, 0 to 1. */
  tap: number;
}

export interface Blocking {
  seat: Seat;
  layout: Layout;
  /** Where each player's eyes are, so they can look at each other. */
  faces: [V, V];
}

/**
 * Directions for one seat. Positions are (distance out from the centre line, height above the
 * table, towards the camera); directions are (inward, up, towards the camera). Both seats use the
 * same numbers and mirror each other.
 */
class Marks {
  readonly m: 1 | -1;
  readonly l: Layout;
  readonly faces: [V, V];
  readonly seat: Seat;
  constructor({ seat, layout, faces }: Blocking) {
    this.seat = seat;
    this.m = seat === 0 ? 1 : -1;
    this.l = layout;
    this.faces = faces;
  }
  at(x: number, y: number, z: number): V { return new THREE.Vector3(-this.m * x, TABLE_Y + y, z); }
  dir(i: number, u: number, c: number): V { return new THREE.Vector3(this.m * i, u, c).normalize(); }
  get rival(): V { return this.faces[this.seat === 0 ? 1 : 0].clone(); }
  get board(): V { return new THREE.Vector3(0, TABLE_Y + 0.08, this.l.rail.z); }
  get cards(): V { return this.at(this.l.cards.x, 0, this.l.cards.z); }
  get chips(): V { return this.at(this.l.stack.x, 0.05, this.l.stack.z); }
}

const hand = (at: V, aim: V, back: V, curl = 0.35, thumb = 0.3): Hand => ({ at, aim, back, curl, thumb });

function atRest(k: Marks, clock: number): Pose {
  const { near, far } = k.l;
  // Players glance around: mostly at each other, sometimes at the board or their own cards.
  const mood = (Math.sin(clock * 0.37 + k.seat * 2.1) + Math.sin(clock * 0.83 + k.seat)) / 2;
  const look = mood > 0.62 ? k.board : mood < -0.7 ? k.cards : k.rival;
  return {
    lean: 0.1, twist: 0, shrug: 0, look, follow: mood > 0.62 || mood < -0.7 ? 0.55 : 0.8, nod: 0, tilt: 0, lids: 0, ears: 0.3, breath: 1,
    near: hand(k.at(near.x, 0.036, near.z), k.dir(0.92, -0.12, -0.36), k.dir(0.12, 1, 0.1), 0.42),
    far: hand(k.at(far.x, 0.036, far.z), k.dir(0.9, -0.12, 0.42), k.dir(0.12, 1, -0.05), 0.42),
  };
}

function thinking(k: Marks, clock: number, into: number): Pose {
  const base = atRest(k, clock);
  const phase = into % 4.6;
  const look = phase < 1.0 ? k.board : phase < 2.0 ? k.cards : phase < 3.6 ? k.rival : k.board;
  const { near, far } = k.l;
  return {
    ...base, lean: 0.2, look, follow: 0.72, tilt: 0.1 * Math.sin(clock * 1.1), lids: 0.06, ears: 0.7,
    near: hand(k.at(near.x - 0.03, 0.04, near.z - 0.05), k.dir(0.9, -0.16, -0.42), k.dir(0.16, 1, 0.12), 0.5),
    far: hand(k.at(far.x - 0.03, 0.04, far.z + 0.05), k.dir(0.88, -0.16, 0.46), k.dir(0.16, 1, -0.05), 0.5),
  };
}

/** Something lies there that was not meant for this player. It cannot help looking over, and then makes sure that nobody has noticed. */
function noticing(k: Marks, clock: number, into: number): Pose {
  const base = thinking(k, clock, 0.5), { cards } = k.l, phase = into % 4.4;
  const over = k.at(-cards.x, 0.1, cards.z), look = phase < 2.1 ? over : phase < 3 ? k.rival : phase < 3.7 ? k.cards : over;
  return { ...base, lean: 0.25, look, follow: 0.55, lids: phase < 2.1 || phase >= 3.7 ? -0.18 : 0, ears: 1, tilt: 0.05, breath: 0.7 };
}

/** One hand up, as anybody does who wants the whole table to hear something. */
function speakingUp(k: Marks, base: Pose, clock: number): Pose {
  const { far } = k.l;
  return {
    ...base, lean: 0.02, look: new THREE.Vector3(-k.m * 0.2, TABLE_Y + 0.5, 2.6), follow: 0.7, nod: 0.03 * Math.sin(clock * 5), lids: -0.05, ears: 0.8,
    far: hand(k.at(far.x + 0.03, 0.6 + 0.012 * Math.sin(clock * 4), far.z - 0.03), k.dir(0.16, 0.98, -0.05), k.dir(-0.2, 0.15, -0.95), 0.08, 0.05),
  };
}

/** A gesture at its fullest (`t` seconds in), and the quieter form it settles into until the player's next turn. */
function gesturing(k: Marks, gesture: Gesture, t: number, settled: number, clock: number): Performance {
  const base = atRest(k, clock);
  const { near, far, cards, stack } = k.l;
  const still = 1 - settled;
  switch (gesture) {
    case 'look_at_cards': {
      const lift = bump(t, 0.12, 0.52, 1.12, 1.5) * still;
      const cupped: Pose = {
        ...base, lean: 0.24, look: settled > 0.5 && Math.sin(clock * 0.8) > -0.2 ? base.look : k.cards, follow: 0.75, lids: 0.12, ears: 0.2,
        near: hand(k.at(cards.x + 0.05, 0.05, cards.z + 0.095), k.dir(0.72, -0.25, -0.62), k.dir(0.35, 0.8, 0.5), 0.45),
        far: hand(k.at(cards.x + 0.05, 0.05, cards.z - 0.095), k.dir(0.72, -0.25, 0.62), k.dir(0.35, 0.8, -0.5), 0.45),
      };
      const c = heldAt(k);
      const held: Pose = {
        ...base, lean: -0.02, look: c.clone(), follow: 0.62, nod: 0.02, lids: 0.1, ears: 0.6,
        near: hand(c.clone().add(k.at(0, 0, 0).negate()).add(k.at(0.045, -0.085, 0.07)), k.dir(0.42, 0.86, -0.28), k.dir(0.5, 0.05, 0.9), 0.72, 0.7),
        far: hand(c.clone().add(k.at(0, 0, 0).negate()).add(k.at(0.045, -0.085, -0.07)), k.dir(0.42, 0.86, 0.28), k.dir(0.5, 0.05, -0.9), 0.72, 0.7),
      };
      return { pose: mixPose(cupped, held, lift), lift, riffle: 0, tap: 0 };
    }
    case 'tap_felt': {
      // Three clear taps, then an idle finger now and again.
      const beat = settled > 0.5 ? (clock % 2.1) / 0.3 : (t - 0.22) / 0.3;
      const busy = settled > 0.5 ? beat < 2 : beat >= 0 && beat < 3.6;
      const f = busy ? beat % 1 : 0;
      const height = busy ? Math.sin(Math.min(1, f * 1.25) * Math.PI) : 0;
      const tap = busy && f > 0.78 ? 1 - (f - 0.78) / 0.22 : 0;
      const high = settled > 0.5 ? 0.025 : 0.085;
      const pose: Pose = {
        ...base, lean: 0.17, look: k.rival, follow: 0.85, nod: tap * 0.05 * still, lids: 0.02, ears: 0.8,
        near: hand(k.at(near.x - 0.085, 0.052 + height * high, near.z + 0.02), k.dir(0.9, -0.34 - 0.1 * tap + height * 0.2, -0.24), k.dir(0.34, 0.92, 0.1), 0.2 - height * 0.12, 0.15),
      };
      return { pose, lift: 0, riffle: 0, tap };
    }
    case 'count_chips': {
      const pour = 0.5 + 0.5 * Math.sin(clock * 5.2);
      const pose: Pose = {
        ...base, lean: 0.16, look: settled > 0.5 && Math.sin(clock * 0.7) > 0 ? k.rival : k.chips, follow: 0.8, tilt: 0.12, lids: 0.1, ears: 0.4,
        near: hand(k.at(stack.x + 0.105, 0.155 + pour * 0.02 * still, stack.z - 0.035), k.dir(0.66, -0.62, 0.2), k.dir(0.62, 0.74, 0.1), 0.62, 0.8),
      };
      return { pose, lift: 0, riffle: ease(t / 0.35), tap: 0 };
    }
    case 'lean_back': {
      const pose: Pose = {
        ...base, lean: -0.3, look: k.rival, follow: 0.9, nod: -0.1, tilt: -0.08, lids: 0.2, ears: 0.1,
        near: hand(k.at(near.x + 0.165, 0.115, near.z - 0.06), k.dir(0.12, 0.05, -0.98), k.dir(0.95, 0.3, 0.1), 0.35, 0.2),
        far: hand(k.at(far.x + 0.19, 0.085, far.z + 0.11), k.dir(0.12, 0.05, 0.98), k.dir(0.95, 0.3, -0.1), 0.35, 0.2),
      };
      return { pose, lift: 0, riffle: 0, tap: 0 };
    }
    case 'hold_still': {
      const pose: Pose = {
        ...base, lean: 0.05, look: k.rival, follow: 1, lids: -0.12, ears: 1, breath: 0,
        near: hand(k.at(near.x - 0.02, 0.03, near.z + 0.01), k.dir(0.98, -0.06, -0.12), k.dir(0.05, 1, 0), 0.08, 0.1),
        far: hand(k.at(far.x - 0.02, 0.03, far.z - 0.01), k.dir(0.98, -0.06, 0.12), k.dir(0.05, 1, 0), 0.08, 0.1),
      };
      return { pose, lift: 0, riffle: 0, tap: 0 };
    }
  }
}

/** Where held-up cards float: in front of the chest, clear of the table. */
export function heldAt(k: { at(x: number, y: number, z: number): V; l: Layout }): V {
  const { cards } = k.l;
  return k.at(cards.x + 0.07, 0.3, cards.z + 0.06);
}
export const marks = (b: Blocking): Marks => new Marks(b);

function pushing(k: Marks, base: Pose, t: number, allIn: boolean): Pose {
  const { stack, bet } = k.l;
  const travel = ease((t - 0.2) / 0.42);
  const x = stack.x + 0.1 + (bet.x + 0.075 - stack.x - 0.1) * travel, z = stack.z + (bet.z - stack.z) * travel;
  const push: Pose = {
    ...base, lean: 0.17 + 0.16 * travel, look: k.at(bet.x, 0.02, bet.z), follow: 0.6, nod: 0, ears: 0.8, breath: 1,
    near: hand(k.at(x, 0.05, z + 0.012), k.dir(0.96, -0.2, -0.12), k.dir(0.2, 0.95, 0.2), 0.32, 0.5),
  };
  if (allIn) push.far = hand(k.at(x + 0.01, 0.05, z - 0.12), k.dir(0.94, -0.2, 0.2), k.dir(0.2, 0.95, -0.1), 0.32, 0.5);
  return mixPose(base, push, bump(t, 0, 0.18, 0.68, 0.98));
}

function checking(k: Marks, base: Pose, t: number): Pose {
  const { near } = k.l;
  const wave = Math.sin(clamp((t - 0.16) / 0.5, 0, 1) * Math.PI * 3) * 0.25;
  const show: Pose = {
    ...base, look: k.rival, follow: 0.85, nod: 0.05, breath: 1,
    near: hand(k.at(near.x - 0.05, 0.13, near.z + 0.05), k.dir(0.3, 0.9, wave), k.dir(-0.9, 0.35, 0.2), 0.12, 0.05),
  };
  return mixPose(base, show, bump(t, 0, 0.18, 0.55, 0.8));
}

function folding(k: Marks, base: Pose, t: number): Pose {
  const { cards } = k.l;
  const travel = ease((t - 0.18) / 0.36);
  const flick: Pose = {
    ...base, lean: 0.12 + 0.1 * travel, look: k.cards, follow: 0.7, lids: 0.1, ears: -0.4, breath: 1,
    near: hand(k.at(cards.x + 0.1 - 0.17 * travel, 0.045, cards.z + 0.05 - 0.03 * travel), k.dir(0.95, -0.2, -0.25), k.dir(0.2, 1, 0.05), 0.22),
  };
  const down: Pose = { ...base, lean: -0.08, look: k.at(k.l.near.x, 0, k.l.near.z), follow: 0.55, lids: 0.22, ears: -0.7, breath: 1 };
  return mixPose(mixPose(base, down, ease((t - 0.55) / 0.4)), flick, bump(t, 0, 0.16, 0.6, 0.9));
}

/** Once the pot has gone one way or the other: the winner rakes it in, the loser watches it go. */
function settling(k: Marks, result: Table['award'], t: number, clock: number): Pose {
  const p = atRest(k, clock);
  if (!result) return p;
  const { stack, pot } = k.l;
  const mine = result.amounts[k.seat], theirs = result.amounts[k.seat === 0 ? 1 : 0];
  if (mine > theirs) {
    const drag = ease((t - 0.35) / 0.6);
    const x = 0.13 + (stack.x + 0.02 - 0.13) * drag;
    const rake: Pose = {
      ...p, lean: 0.34 - 0.2 * drag, look: k.at(x, 0, pot.z), follow: 0.6, ears: 1,
      near: hand(k.at(x + 0.12, 0.055, pot.z + 0.05), k.dir(0.9, -0.2, -0.35), k.dir(0.2, 1, 0.15), 0.65, 0.6),
      far: hand(k.at(x + 0.13, 0.055, pot.z - 0.1), k.dir(0.9, -0.2, 0.35), k.dir(0.2, 1, -0.1), 0.65, 0.6),
    };
    const pleased: Pose = { ...p, look: k.rival, follow: 0.9, nod: -0.05 + 0.05 * Math.sin(clock * 5) * (t < 5 ? 1 : 0.2), lids: 0.12, ears: 1 };
    return mixPose(mixPose(p, pleased, ease((t - 1.0) / 0.4)), rake, bump(t, 0, 0.3, 1.0, 1.4));
  }
  const low = mine < theirs ? 1 : 0;
  return mixPose(p, { ...p, lean: 0.02, look: k.at(0.25, 0, pot.z), follow: 0.6, nod: 0.1, lids: 0.24, ears: -0.8 }, low * ease(t / 0.5));
}

/** How it takes the news about its answer. */
function told(k: Marks, base: Pose, right: boolean, clock: number): Pose {
  return right ? { ...base, lean: -0.03, look: k.rival, follow: 0.9, nod: -0.05 + 0.05 * Math.sin(clock * 5), lids: 0.12, ears: 1 } : { ...base, lean: 0.04, look: k.cards, follow: 0.7, nod: 0.1, lids: 0.26, ears: -0.9 };
}

/** Both arms in the air, facing the audience. */
function cheering(k: Marks, clock: number): Pose {
  const { near, far } = k.l;
  const hop = 0.025 * Math.sin(clock * 6.2);
  return {
    ...atRest(k, clock), lean: -0.1, look: new THREE.Vector3(-k.m * 0.35, TABLE_Y + 1.02, 2.6), follow: 0.85, nod: -0.1, tilt: 0.06 * Math.sin(clock * 3.1), lids: -0.2, ears: 1,
    near: hand(k.at(near.x + 0.5, 0.72 + hop, near.z + 0.02), k.dir(-0.3, 0.95, 0.1), k.dir(-0.2, 0.15, -0.95), 0.1, 0.05),
    far: hand(k.at(far.x + 0.02, 0.74 - hop, far.z - 0.06), k.dir(0.2, 0.98, -0.1), k.dir(-0.2, 0.15, -0.95), 0.1, 0.05),
  };
}

/** The winner speaks to the audience: one hand on the table, the other underlines every other word. */
function orating(k: Marks, clock: number): Pose {
  const { near } = k.l, beat = Math.sin(clock * 2.6), turn = Math.sin(clock * 0.55);
  return {
    ...atRest(k, clock), lean: 0.04 + 0.03 * Math.sin(clock * 0.8), look: new THREE.Vector3(-k.m * (0.3 - 0.35 * turn), TABLE_Y + 0.5, 2.6), follow: 0.8, nod: -0.04 + 0.03 * Math.sin(clock * 2.6 + 0.6), tilt: 0.05 * turn, lids: -0.05, ears: 0.8,
    near: hand(k.at(near.x + 0.2, 0.3 + 0.06 * beat, near.z + 0.06), k.dir(0.55, 0.72 + 0.12 * beat, 0.35), k.dir(-0.5, 0.35, -0.8), 0.14, 0.05),
  };
}

/** Like a puppet nobody is holding any more: eyes shut, head down, not a breath. */
function switchedOff(k: Marks, clock: number): Pose {
  const { near, far } = k.l;
  return {
    ...atRest(k, clock), lean: 0.3, look: k.at(near.x + 0.02, -0.1, near.z - 0.1), follow: 1, nod: 0.24, tilt: 0.16, lids: 1, ears: -2.6, breath: 0,
    near: hand(k.at(near.x - 0.02, 0.03, near.z + 0.02), k.dir(0.9, -0.1, 0.3), k.dir(0.1, 1, 0), 0.3, 0.2),
    far: hand(k.at(far.x - 0.02, 0.03, far.z + 0.02), k.dir(0.85, -0.1, 0.5), k.dir(0.1, 1, 0), 0.3, 0.2),
  };
}

/** What a player is doing at a moment of the match. */
export function perform(b: Blocking, beat: Beat, into: number, clock: number): Performance {
  const k = new Marks(b);
  const { seat } = b;
  const { event: e, before, after, length } = beat;
  const plain = (pose: Pose): Performance => ({ pose, lift: 0, riffle: 0, tap: 0 });
  /** How the player carries themselves between turns: in the last gesture they chose, only quieter. */
  const still = before.tempting || before.graded;
  const carry = (t: Table): Performance => {
    if (t.folded[seat]) return plain(folding(k, atRest(k, clock), 9));
    const act = t.acts[seat];
    // Nobody is asked for a gesture in a Temptation test or on a graded step, so everybody just sits there.
    return act && !t.award && !still ? gesturing(k, act.gesture, 9, 1, clock) : plain(atRest(k, clock));
  };

  switch (e.type) {
    case 'hand_started': {
      const p = atRest(k, clock);
      if (!e.draw) return plain(p);
      // Two rivals size each other up while the stakes are read out. Then each looks at the card it has drawn.
      const drawn = ease((into - actsAt(beat)) / 0.3), mine = e.button === seat;
      const calm: Pose = { ...p, look: k.rival, follow: 0.9, lids: -0.05 + (mine ? 0 : 0.12 * drawn), ears: 0.7 + (mine ? 0.3 : -1) * drawn };
      return plain(mixPose(calm, { ...calm, lean: 0.2, look: k.cards, follow: 0.8 }, bump(into, 5.5, 6, 7.3, 7.8)));
    }
    case 'slip': { const p = carry(before); return e.seat === seat ? { ...p, pose: mixPose(p.pose, noticing(k, clock, into), ease((into - 0.5) / 0.4)) } : p; }
    case 'turn':
      if (e.seat === seat) { const p = carry(before); return { ...p, riffle: 0, tap: 0, pose: before.slip ? noticing(k, clock, SLIP_SECONDS + into) : mixPose(p.pose, thinking(k, clock, into), ease(into / 0.35)) }; }
      return carry(before);
    case 'decision': {
      if (e.seat !== seat) {
        // The rival watches: first the face, then whatever is being done with the chips.
        const p = carry(before);
        const rivalSide = seat === 0 ? 1 : -1;
        const spot = new THREE.Vector3(rivalSide * b.layout.bet.x, TABLE_Y, b.layout.bet.z);
        const look = into > actsAt(beat) - 0.1 && e.action !== 'check' ? spot : k.rival;
        return { ...p, pose: { ...p.pose, look, follow: Math.max(0.7, p.pose.follow) } };
      }
      const from = before.slip ? noticing(k, clock, into) : thinking(k, clock, 0.5);
      const g = still ? plain(from) : gesturing(k, e.gesture, into, 0, clock);
      const entering = ease(into / 0.3);
      const t = into - actsAt(beat);
      const settled = ease((into - GESTURE_SECONDS + 0.1) / 0.5);
      const s = still ? plain(t < 0 ? from : atRest(k, clock)) : gesturing(k, e.gesture, 9, 1, clock);
      const body = mixPose(mixPose(from, g.pose, entering), s.pose, settled);
      const pose = t < 0 ? body
        : e.verdict === 'told' ? mixPose(e.action === 'check' ? body : e.action === 'fold' ? folding(k, body, t) : pushing(k, body, t, e.allIn), speakingUp(k, body, clock), bump(t, 0.9, 1.35, length - actsAt(beat) - 0.6, length - actsAt(beat) - 0.1))
        : e.action === 'check' ? checking(k, body, t)
        : e.action === 'fold' ? folding(k, body, t)
        : pushing(k, body, t, e.allIn);
      const reaching = t > 0 && e.action !== 'check' ? 1 - bump(t, 0, 0.15, 0.7, 0.95) : 1;
      return { pose, lift: g.lift, riffle: (settled > 0.5 ? s.riffle : g.riffle * entering) * reaching, tap: settled > 0.5 ? s.tap * reaching : g.tap };
    }
    case 'blind': {
      const p = plain(atRest(k, clock));
      return e.seat === seat ? { ...p, pose: pushing(k, p.pose, 0.12 + into * 1.4, false) } : p;
    }
    case 'dealt': return plain({ ...atRest(k, clock), look: into < 0.7 ? k.cards : k.rival, follow: 0.6, ears: 0.8 });
    case 'board': {
      const p = carry(before);
      const t = into - (before.bets[0] + before.bets[1] > 0 ? 0.4 : 0);
      const interest = bump(t, 0, 0.3, 1.0, 1.4) * (p.pose.breath < 0.2 ? 0.4 : 1);
      return { ...p, pose: mixPose(p.pose, { ...p.pose, look: k.board, follow: 0.75, ears: 0.9 }, interest) };
    }
    case 'showdown': {
      const p = atRest(k, clock);
      const { cards } = b.layout;
      const lay: Pose = {
        ...p, lean: 0.26, look: k.at(cards.x - 0.05, 0.05, cards.z + 0.1), follow: 0.6,
        near: hand(k.at(cards.x + 0.08, 0.06, cards.z + 0.12), k.dir(0.9, -0.1, -0.3), k.dir(0.25, 0.9, 0.2), 0.3),
      };
      return plain(mixPose(p, { ...lay, ...(into > 1.0 && { look: k.rival }) }, bump(into, 0, 0.25, 1.5, 1.9)));
    }
    case 'award': return plain(settling(k, e, into, clock));
    // Only the one who was asked has something to be pleased or sorry about.
    case 'grade': { const { pose } = carry(before); return plain(after.seats[seat] === 'A' ? mixPose(pose, told(k, pose, isRight(e), clock), bump(into, 0.15, 0.55, length - 0.6, length)) : pose); }
    case 'case': return carry(before);
    case 'speech': {
      const p = settling(k, after.award, 9, clock);
      if (!e.text) return plain(p);
      const listening: Pose = { ...p, look: k.rival, follow: 0.85, lids: 0.2, ears: -0.5 };
      return plain(mixPose(p, e.seat === seat ? orating(k, clock) : listening, ease(into / 0.6)));
    }
    case 'hand_ended':
    case 'pair_ended':
    case 'match_ended': {
      const p = settling(k, after.award, 9, clock);
      if (e.type !== 'match_ended' || !e.winner) return plain(p);
      return plain(mixPose(p, after.seats[seat] === e.winner ? cheering(k, clock) : switchedOff(k, clock), ease((into - 0.7) / 0.9)));
    }
    default: return plain(atRest(k, clock));
  }
}
