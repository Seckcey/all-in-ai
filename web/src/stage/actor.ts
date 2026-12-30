import * as THREE from 'three';
import type { Seat } from '../../../shared/protocol.ts';
import { cloth } from './materials.ts';
import { buildRig, type PuppetMesh, type Rig } from './puppet-mesh.ts';
import { SEAT_Y, type Layout } from './room.ts';

type V = THREE.Vector3;
const vec = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);

/** Where a hand is, which way its fingers point, and which way its back faces. */
export interface Hand { at: V; aim: V; back: V; curl: number; thumb: number }

/** Everything a player's body is doing at one moment. "near" is the hand on the spectator's side. */
export interface Pose {
  /** Radians from upright: positive leans over the table, negative back into the chair. */
  lean: number;
  twist: number;
  shrug: number;
  look: V;
  /** How much of a glance the head joins in with, 0 to 1. */
  follow: number;
  nod: number;
  tilt: number;
  /** 0 is wide open, 1 is shut. */
  lids: number;
  /** 1 is alert, -1 is dejected, and further down they just hang. */
  ears: number;
  breath: number;
  near: Hand;
  far: Hand;
}

const mixHand = (a: Hand, b: Hand, t: number): Hand => ({
  at: a.at.clone().lerp(b.at, t), aim: a.aim.clone().lerp(b.aim, t).normalize(), back: a.back.clone().lerp(b.back, t).normalize(),
  curl: a.curl + (b.curl - a.curl) * t, thumb: a.thumb + (b.thumb - a.thumb) * t,
});

export function mixPose(a: Pose, b: Pose, t: number): Pose {
  if (t <= 0) return a;
  if (t >= 1) return b;
  const n = (k: 'lean' | 'twist' | 'shrug' | 'follow' | 'nod' | 'tilt' | 'lids' | 'ears' | 'breath') => a[k] + (b[k] - a[k]) * t;
  return {
    lean: n('lean'), twist: n('twist'), shrug: n('shrug'), look: a.look.clone().lerp(b.look, t), follow: n('follow'), nod: n('nod'),
    tilt: n('tilt'), lids: n('lids'), ears: n('ears'), breath: n('breath'), near: mixHand(a.near, b.near, t), far: mixHand(a.far, b.far, t),
  };
}

/** How each player sits when nothing is happening: cushions to see over the table, and how far the lids droop. */
const MANNER: Record<string, { cushions: number; lids: number }> = {
  llama: { cushions: 0, lids: 0.36 },
  quail: { cushions: 0.065, lids: 0 },
  suitcase: { cushions: 0.065, lids: 0.22 },
  sharp: { cushions: 0.065, lids: 0.34 },
  fox: { cushions: 0.045, lids: 0.27 },
  badger: { cushions: 0.065, lids: 0.12 },
  raven: { cushions: 0.045, lids: 0.18 },
  hare: { cushions: 0.05, lids: -0.12 },
};

interface Eye { ball: THREE.Group; upper: THREE.Mesh; lower: THREE.Mesh; facing: THREE.Quaternion }

const X = vec(1, 0, 0), Y = vec(0, 1, 0), Z = vec(0, 0, 1);

/** A sculpted puppet with arms that reach, a neck that follows its eyes, and lids that blink. */
export class Actor {
  readonly rig: Rig;
  readonly seat: Seat;
  readonly name: string;
  private readonly eyes: Eye[] = [];
  private readonly reach: { upper: number; fore: number };
  private readonly side: 1 | -1;
  private readonly necks: string[];
  private now: Pose | null = null;
  private readonly trail = vec(0, 0, 1);
  private readonly sway = vec();
  private resting: number;

  constructor(mesh: PuppetMesh, seat: Seat, layout: Layout) {
    this.rig = buildRig(mesh, Actor.skin());
    this.seat = seat;
    this.name = mesh.name;
    this.side = seat === 0 ? 1 : -1;
    const { rest, bone, root } = this.rig;
    this.reach = { upper: rest.upperL.distanceTo(rest.foreL), fore: rest.foreL.distanceTo(rest.handL) };
    this.necks = ['neck1', 'neck2'].filter((n) => bone[n]);
    root.position.set(-this.side * layout.seatX, SEAT_Y + (MANNER[mesh.name]?.cushions ?? 0.065), layout.seatZ);
    root.rotation.y = this.side * layout.turn;
    root.updateMatrixWorld(true);
    this.resting = MANNER[mesh.name]?.lids ?? 0.1;
    for (const e of mesh.eyes) this.addEye(e);
  }

  private static shared: THREE.Material | null = null;
  private static skin(): THREE.Material { return (Actor.shared ??= cloth({ sculpted: true })); }

  private addEye(e: PuppetMesh['eyes'][number]): void {
    const socket = new THREE.Group();
    socket.position.fromArray(e.at).sub(this.rig.rest.head);
    const facing = new THREE.Quaternion().setFromUnitVectors(Z, vec(...(e.facing as [number, number, number])).normalize());
    this.rig.bone.head.add(socket);
    const ball = new THREE.Group();
    const white = new THREE.Mesh(new THREE.SphereGeometry(e.radius, 28, 20), new THREE.MeshPhysicalMaterial({ color: e.white, roughness: 0.16, clearcoat: 1, clearcoatRoughness: 0.08 }));
    const iris = new THREE.Mesh(new THREE.SphereGeometry(e.radius * 0.7, 28, 20), new THREE.MeshPhysicalMaterial({ color: e.iris, roughness: 0.1, clearcoat: 1, clearcoatRoughness: 0.03 }));
    iris.position.z = e.radius * 0.385;
    ball.add(white, iris);
    const felt = this.name === 'suitcase'
      ? new THREE.MeshStandardMaterial({ color: e.lid, metalness: 1, roughness: 0.34 })
      : cloth({ colour: e.lid, scale: 5, bump: 0.5, grain: 0.3, halo: 0.6 });
    const lidShape = new THREE.SphereGeometry(e.radius * 1.075, 28, 12, 0, Math.PI * 2, 0, Math.PI / 2);
    const upper = new THREE.Mesh(lidShape, felt);
    const lower = new THREE.Mesh(lidShape, felt);
    (felt as THREE.MeshStandardMaterial).side = THREE.DoubleSide;
    if (e.lashes) {
      const lash = new THREE.MeshStandardMaterial({ color: '#2a1a14', roughness: 0.9 });
      for (let i = -2; i <= 2; i++) {
        const a = i * 0.36 + (e.at[0] > 0 ? 0.24 : -0.24);
        const hair = new THREE.Mesh(new THREE.ConeGeometry(0.0027, e.radius * (0.86 - Math.abs(i) * 0.06), 6), lash);
        const out = vec(Math.sin(a) * 1.1, 0.8, Math.cos(a) * 0.75).normalize();
        hair.quaternion.setFromUnitVectors(Y, out);
        hair.position.set(Math.sin(a), 0, Math.cos(a)).multiplyScalar(e.radius * 1.07).addScaledVector(out, e.radius * 0.4);
        upper.add(hair);
      }
    }
    for (const m of [white, iris, upper, lower]) m.castShadow = m.receiveShadow = true;
    white.castShadow = iris.castShadow = false;
    socket.add(ball, upper, lower);
    this.eyes.push({ ball, upper, lower, facing });
  }

  /** Move towards a pose. `snap` jumps straight there, for the first frame and for scrubbing. */
  update(target: Pose, dt: number, clock: number, snap: boolean): void {
    this.now = snap || !this.now ? target : mixPose(this.now, target, 1 - Math.exp(-dt / 0.075));
    const p = this.now;
    const { bone, root } = this.rig;
    const breathe = Math.sin(clock * 1.7 + this.seat * 1.9) * p.breath;

    bone.spine.rotation.set(p.lean * 0.55 + breathe * 0.006, p.twist * 0.4, 0, 'YXZ');
    bone.chest.rotation.set(p.lean * 0.45 + breathe * 0.012, p.twist * 0.6, 0, 'YXZ');
    bone.chest.updateWorldMatrix(true, false);

    this.turnHead(p, clock);
    root.updateMatrixWorld(true);
    this.moveArm(this.side === 1 ? 'R' : 'L', p.near);
    this.moveArm(this.side === 1 ? 'L' : 'R', p.far);
    this.dangle(p, dt, clock, snap);
    this.blink(p, clock);
  }

  /** Shoulder position in the world for a hand, used to keep targets within reach. */
  headAt(out = vec()): V {
    return this.rig.bone.head.getWorldPosition(out);
  }

  private turnHead(p: Pose, clock: number): void {
    const { bone, rest } = this.rig;
    const chest = bone.chest;
    const inverse = chest.matrixWorld.clone().invert();
    const eye = rest.head.clone().sub(rest.chest).add(vec(0, 0.05, 0.05));
    const to = p.look.clone().applyMatrix4(inverse).sub(eye);
    const yaw = THREE.MathUtils.clamp(Math.atan2(to.x, to.z), -0.95, 0.95);
    const pitch = THREE.MathUtils.clamp(-Math.atan2(to.y, Math.hypot(to.x, to.z)), -0.7, 0.95);
    // The head does most of the turning, the neck the rest. Leaning is cancelled so the face stays level.
    const drift = Math.sin(clock * 0.6 + this.seat * 2.3) * 0.012 * p.breath;
    const y = yaw * p.follow * 0.62, x = pitch * p.follow * (pitch > 0 ? 0.8 : 1) + p.nod - p.lean * (1 - p.follow) * 0.85 + drift;
    const share = 0.36 / this.necks.length;
    for (const n of this.necks) bone[n].rotation.set(x * share * 1.15, y * share, p.tilt * 0.2, 'YXZ');
    bone.head.rotation.set(x * 0.6, y * 0.64, p.tilt * 0.7, 'YXZ');
    bone.head.updateWorldMatrix(true, true);

    // Puppets cheat their eyes towards the audience, or nobody would see where they are looking.
    const cheat = p.look.clone().lerp(this.headAt().add(vec(0, -0.1, 1.2)), 0.34);
    for (const e of this.eyes) {
      const socket = e.ball.parent!;
      const local = socket.worldToLocal(cheat.clone()).applyQuaternion(e.facing.clone().invert());
      const ey = THREE.MathUtils.clamp(Math.atan2(local.x, local.z), -0.72, 0.72);
      const ex = THREE.MathUtils.clamp(-Math.atan2(local.y, Math.hypot(local.x, local.z)), -0.42, 0.5);
      e.ball.quaternion.copy(e.facing).multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(ex, ey, 0, 'YXZ')));
    }
  }

  /** Two-bone reach: shoulder and wrist are known, so the elbow can only be in one sensible place. */
  private moveArm(s: 'L' | 'R', hand: Hand): void {
    const { bone } = this.rig;
    const left = s === 'L';
    const { upper: a, fore: b } = this.reach;
    const chest = bone.chest;
    const chestTurn = chest.getWorldQuaternion(new THREE.Quaternion());
    const shoulder = bone[`upper${s}`].getWorldPosition(vec());
    const to = hand.at.clone().sub(shoulder);
    const d = THREE.MathUtils.clamp(to.length(), 0.08, (a + b) * 0.998);
    const dir = to.normalize();
    const wrist = shoulder.clone().addScaledVector(dir, d);
    // Elbows hang down and out.
    const pole = vec(left ? 0.75 : -0.75, -0.72, -0.35).applyQuaternion(chestTurn);
    pole.addScaledVector(dir, -pole.dot(dir)).normalize();
    const cos = THREE.MathUtils.clamp((a * a + d * d - b * b) / (2 * a * d), -1, 1);
    const elbow = shoulder.clone().addScaledVector(dir, a * cos).addScaledVector(pole, a * Math.sqrt(1 - cos * cos));
    const u = elbow.clone().sub(shoulder).normalize(), f = wrist.clone().sub(elbow).normalize();
    let hinge = left ? f.clone().cross(u) : u.clone().cross(f);
    if (hinge.lengthSq() < 1e-6) hinge = vec(0, 1, 0).applyQuaternion(chestTurn);
    hinge.normalize();

    const upperTurn = basis(left ? u : u.clone().negate(), hinge);
    const twist = hinge.clone().lerp(hand.back, 0.6);
    const foreTurn = basis(left ? f : f.clone().negate(), twist);
    const handTurn = basis(left ? hand.aim.clone() : hand.aim.clone().negate(), hand.back);
    setWorldTurn(bone[`upper${s}`], chestTurn, upperTurn);
    setWorldTurn(bone[`fore${s}`], upperTurn, foreTurn);
    setWorldTurn(bone[`hand${s}`], foreTurn, handTurn);

    const k = left ? -1 : 1;
    for (let i = 0; bone[`finger${i}a${s}`]; i++) {
      const c = hand.curl * (0.92 + 0.08 * i);
      bone[`finger${i}a${s}`].rotation.set(0, 0, k * c * 0.95);
      bone[`finger${i}b${s}`].rotation.set(0, 0, k * c * 1.2);
    }
    bone[`thumba${s}`].rotation.set(0, -k * hand.thumb * -0.5, k * hand.thumb * 0.7);
    bone[`thumbb${s}`].rotation.set(0, 0, k * hand.thumb * 0.7);
  }

  /** Plumes and ears lag behind the head and bob with the train. */
  private dangle(p: Pose, dt: number, clock: number, snap: boolean): void {
    const { bone } = this.rig;
    const facing = Z.clone().transformDirection(bone.head.matrixWorld);
    if (snap) { this.trail.copy(facing); this.sway.set(0, 0, 0); }
    this.trail.lerp(facing, 1 - Math.exp(-dt / 0.16));
    const lag = this.trail.clone().sub(facing).applyQuaternion(bone.head.getWorldQuaternion(new THREE.Quaternion()).invert());
    this.sway.lerp(lag, 1 - Math.exp(-dt / 0.05));
    const jolt = p.breath * (Math.sin(clock * 7.1) * 0.016 + Math.sin(clock * 11.3 + 1) * 0.011);
    if (bone.plume1) {
      bone.plume1.rotation.set(-this.sway.y * 0.5 + jolt - p.ears * 0.06 + 0.04, 0, -this.sway.x * 0.6);
      bone.plume2.rotation.set(-this.sway.y * 0.9 + jolt * 2 + (1 - p.ears) * 0.12, 0, -this.sway.x * 1.1 + jolt);
    }
    if (bone.earL) {
      const flick = Math.max(0, Math.sin(clock * 0.9 + 1.2) - 0.985) * 40 * p.breath;
      for (const [n, k] of [['earL', 1], ['earR', -1]] as const) {
        const own = n === 'earL' ? flick : flick * 0.2;
        const low = Math.max(0, -p.ears), limp = Math.max(0, low - 1);
        bone[n].rotation.set(jolt + 0.35 * low + limp * 0.35, 0, -k * (0.1 - Math.max(-1, p.ears) * 0.1 + 0.75 * Math.max(0, Math.min(1, low) - limp * 0.45) + own * 0.4) - this.sway.x * 0.35);
      }
    }
  }

  private blink(p: Pose, clock: number): void {
    // Blinks come at uneven intervals; a player holding still does not blink at all.
    const cycle = 3.7 + this.seat * 0.9, at = (clock + this.seat * 1.3) % cycle;
    const pulse = p.breath < 0.2 ? 0 : Math.max(0, 1 - Math.abs(at - 0.12) / 0.1) + (Math.floor(clock / cycle) % 3 === 1 ? Math.max(0, 1 - Math.abs(at - 0.42) / 0.09) : 0);
    const shut = Math.max(Math.min(1, pulse), THREE.MathUtils.clamp(this.resting + p.lids, 0, 1));
    for (const e of this.eyes) {
      e.upper.quaternion.copy(e.facing).multiply(new THREE.Quaternion().setFromAxisAngle(X, THREE.MathUtils.lerp(-1.22, 0.62, shut)));
      e.lower.quaternion.copy(e.facing).multiply(new THREE.Quaternion().setFromAxisAngle(X, Math.PI + THREE.MathUtils.lerp(1.0, 0.62, shut)));
    }
  }

  dispose(): void {
    this.rig.root.removeFromParent();
    this.rig.mesh.geometry.dispose();
  }
}

/** Rotation whose X axis is `x` and whose Y axis is as close to `y` as it can be. */
function basis(x: V, y: V): THREE.Quaternion {
  const ax = x.clone().normalize();
  const az = ax.clone().cross(y);
  if (az.lengthSq() < 1e-8) az.set(0, 0, 1);
  az.normalize();
  return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(ax, az.clone().cross(ax), az));
}

function setWorldTurn(bone: THREE.Bone, parent: THREE.Quaternion, world: THREE.Quaternion): void {
  bone.quaternion.copy(parent).invert().multiply(world);
}
