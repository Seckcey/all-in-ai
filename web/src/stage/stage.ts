import * as THREE from 'three';
import { BlendFunction, BloomEffect, EffectComposer, EffectPass, NoiseEffect, RenderPass, VignetteEffect } from 'postprocessing';
import type { Card } from '../../../shared/cards.ts';
import type { Character, PlayerInfo, Seat, Side } from '../../../shared/protocol.ts';
import { CHIP_VALUES, ROBOT_COLOURS, SUITCASE, TWIN } from '../art/palette.ts';
import { actsAt, boardCards, darkness, HOLE_CARDS, type Beat, type Table, type Timeline } from '../replay/timeline.ts';
import { ease, heldAt, marks, perform, type Blocking, type Performance } from './acting.ts';
import { Actor } from './actor.ts';
import { CHIP, ChipField, FEW, fewest, pilePlaces, stackPlaces } from './chips.ts';
import { GradeEffect } from './grade.ts';
import { Crane, restOf, shotOf, type Shot } from './camera.ts';
import { knock, Life, rattle } from './life.ts';
import { CarriageLight, type Lamp } from './light.ts';
import { loadPuppetMesh, redress, type PuppetMesh } from './puppet-mesh.ts';
import { CardProp, deckProp, mixPlacement, type Placement } from './props.ts';
import { buildRoom, CARD, LEAN, PAIR_GAP, surroundings, TABLE_Y, TALL, WIDE, type Layout, type Room } from './room.ts';

export interface View {
  timeline: Timeline;
  /** Seconds along the timeline. */
  time: number;
  /** The visitor stopped to look, so the time stands still. */
  paused: boolean;
  cast: Record<Side, PlayerInfo>;
  /** Stand both players' own cards up for the audience. Otherwise they lie face down until the showdown. */
  peek: boolean;
  /** 0 at the first hand of the match, 1 at the last: sets the hour outside. */
  progress: number;
  /** The beat that playback reached by leaving out a swapped hand. The train comes out of the tunnel there. */
  emergedAt: number;
  /** Who is saying out loud what it thinks. */
  talking: Seat | null;
  /** How many times faster than normal it plays. The camera stays put when things go by too fast for it. */
  speed: number;
}

export type Anchor = 'pot' | 'bet0' | 'bet1' | 'stack0' | 'stack1' | 'mind0' | 'mind1' | 'line0' | 'line1' | 'hole0' | 'hole1' | 'window';

const QUARTER = Math.PI / 2;
const SEATS: Seat[] = [0, 1];
const euler = (x: number, y: number, z: number, order: THREE.EulerOrder = 'YXZ') => new THREE.Quaternion().setFromEuler(new THREE.Euler(x, y, z, order));
const LIGHT = {
  reading: new THREE.Color('#ffeed6'), sconce: new THREE.Color('#ffcf90'), alarm: new THREE.Color('#ff2a12'),
  passing: new THREE.Color('#ffb45e').multiplyScalar(1.6), key: new THREE.Color('#fff1dd'), bulb: new THREE.Color('#ffc47c'), shade: new THREE.Color('#ff9a45'),
};
/** What comes in through the window, from dusk through the night to dawn: how bright, and which colour. */
const SKY: [hour: number, bright: number, colour: THREE.Color][] = [
  [0.1, 1.5, new THREE.Color('#ff9a78')], [0.24, 0.95, new THREE.Color('#a48fd0')], [0.42, 0.8, new THREE.Color('#6f9be8')], [0.7, 0.8, new THREE.Color('#7aa3ea')], [0.86, 1.2, new THREE.Color('#d6a6b8')], [1, 1.9, new THREE.Color('#ffc79c')],
];
/**
 * How bright every lamp is when nothing special is going on, found by looking at pictures. `bounce` is how much of the
 * key light the room sends on, `globe` and `glow` how bright the lamps themselves look, `small` the table lamp on phones,
 * where the cards stand right beside it.
 */
const POWER = { key: 30, bounce: 1.8, bulb: 2.8, shade: 1.6, sconces: 1.1, sky: 2.8, seat: 1.3, rim: 1.6, surroundings: 0.7, glow: 1.8, globe: 2, small: 0.6 };
/** What there is to see before the first hand. */
const nothingYet = ({ latest }: Timeline): Beat => ({ index: -1, event: { type: 'match_ended', reason: 'stopped', seq: -1, t: 0 }, before: latest, after: latest, start: 0, length: 1 });

/** Draws one moment of a match. Give it a point in time and it works out every body, chip and card. */
export class Stage {
  readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(30, 1, 0.3, 14);
  private readonly composer: EffectComposer;
  private readonly lite: boolean;
  private layout: Layout = WIDE;
  private room: Room | null = null;
  private life: Life | null = null;
  private readonly chips = new ChipField();
  private readonly board: CardProp[] = [];
  private readonly hole: [CardProp[], CardProp[]] = [[], []];
  private readonly deck: THREE.Group;
  private readonly puck: THREE.Mesh;
  private readonly rings: THREE.Mesh[] = [];
  private readonly meshes = new Map<string, Promise<PuppetMesh>>();
  private actors = new Map<string, Actor>();
  private castKey = '';
  private readonly key: THREE.SpotLight;
  private readonly light = new CarriageLight();
  private readonly crane = new Crane(restOf(WIDE));
  /** Sees what the camera sees, but does not sway with the train. Whatever is written over the picture goes by this one. */
  private readonly sight = new THREE.PerspectiveCamera();
  /** Whether the wheels ran over a set of points since the last picture. */
  jolted = false;
  /** Whether the last picture was taken from a new place, so that what is written over it has to follow. */
  moved = false;
  private readonly lamps: Record<Lamp, THREE.Color> = { key: new THREE.Color(), bulb: new THREE.Color(), shade: new THREE.Color(), sconces: new THREE.Color(), sky: new THREE.Color(), left: new THREE.Color(), right: new THREE.Color() };
  private readonly rim: THREE.DirectionalLight;
  private readonly reading: [THREE.SpotLight, THREE.SpotLight];
  private readonly glow = [0.6, 0.6];
  private peek = 0;
  private lastBeat = -1;
  private lastInto = 0;
  private clock = 0;
  private run = 0;
  private last = 0;
  /** So few chips in the match that every one of them is on the table. */
  private loose = false;
  private size = { w: 0, h: 0 };
  /** Pixels drawn per CSS pixel: what the screen deserves, what this machine keeps up with, and what is set now. */
  private readonly best: number;
  private scale: number;
  private fitted = { w: 0, h: 0, scale: 0 };
  private slow = 0;
  private stillFor = 0;
  private readonly bloom: BloomEffect;
  private preparing: Promise<unknown> = Promise.resolve();
  /** Settled once the light for this room has arrived. */
  private lit: Promise<void> = Promise.resolve();
  /** Set when the visitor prefers less motion: no swaying, no racing scenery. */
  calm = false;
  ready = false;

  constructor(canvas: HTMLCanvasElement, options: { lite: boolean }) {
    this.lite = options.lite;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', stencil: false, depth: false });
    this.renderer.toneMapping = THREE.NoToneMapping;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.info.autoReset = false;
    this.renderer.debug.checkShaderErrors = import.meta.env.DEV;
    // Ordinary screens get extra samples, sharp ones are sharp already.
    this.scale = this.best = Math.min(2, Math.max(1.5, devicePixelRatio));
    this.scene.background = new THREE.Color('#0a0c0c');
    this.scene.environment = surroundings(this.renderer);
    this.scene.environmentIntensity = 0.5;

    this.key = new THREE.SpotLight('#fff1dd', 52, 0, 0.46, 0.85, 2);
    this.key.castShadow = true;
    this.key.shadow.mapSize.setScalar(this.lite ? 1024 : 2048);
    this.key.shadow.camera.near = 2;
    this.key.shadow.camera.far = 6.5;
    this.key.shadow.bias = -0.0004;
    this.key.shadow.normalBias = 0.011;
    this.key.shadow.radius = 4;
    this.rim = new THREE.DirectionalLight('#9cc0ff', 1.2);
    this.rim.position.set(0, 1.9, -2);
    const reading = () => new THREE.SpotLight('#ffeed6', 8, 0, 0.4, 0.95, 2);
    this.reading = [reading(), reading()];
    this.scene.add(this.key, this.key.target, this.rim, ...this.reading.flatMap((r) => [r, r.target]), this.chips.mesh);

    const detail = this.lite ? 0.75 : 1;
    for (let i = 0; i < 5; i++) this.board.push(new CardProp(detail));
    for (const seat of SEATS) for (let i = 0; i < 2; i++) this.hole[seat].push(new CardProp(detail));
    this.deck = deckProp(detail);
    this.puck = dealerPuck();
    this.scene.add(...this.board.map((c) => c.group), ...this.hole.flat().map((c) => c.group), this.deck, this.puck);
    for (let i = 0; i < 2; i++) {
      const ring = new THREE.Mesh(new THREE.RingGeometry(0.93, 1, 40).rotateX(-QUARTER), new THREE.MeshBasicMaterial({ color: '#ffe3b0', transparent: true, depthWrite: false }));
      ring.visible = false;
      this.rings.push(ring);
      this.scene.add(ring);
    }

    this.composer = new EffectComposer(this.renderer, { frameBufferType: THREE.HalfFloatType, multisampling: this.lite ? 2 : 4 });
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    const bloom = this.bloom = new BloomEffect({ intensity: 0.75, luminanceThreshold: 1.15, luminanceSmoothing: 0.3, mipmapBlur: true, radius: 0.72 });
    const grain = new NoiseEffect({ blendFunction: BlendFunction.OVERLAY, premultiply: false });
    grain.blendMode.opacity.value = 0.06;
    this.composer.addPass(new EffectPass(this.camera, bloom, new VignetteEffect({ darkness: 0.42, offset: 0.32 }), new GradeEffect({ exposure: 1.0 }), grain));
  }

  resize(w: number, h: number): void {
    if (w < 2 || h < 2) return;
    const layout = w / h < 1.15 ? TALL : WIDE;
    this.size = { w, h };
    this.camera.aspect = w / h;
    if (layout !== this.layout || !this.room) this.build(layout);
    this.aim();
    // The room can get ready while the players are still on their way.
    if (!this.ready) { this.fit(this.scale); this.preparing = this.prepare(); }
  }

  /** Changing its size wipes the canvas, so once people are watching this happens right before a picture is drawn. */
  private fit(scale: number): void {
    const { w, h } = this.size;
    if (this.fitted.w === w && this.fitted.h === h && this.fitted.scale === scale) return;
    this.fitted = { w, h, scale };
    this.renderer.setPixelRatio(scale);
    this.composer.setSize(w, h, false);
  }

  /**
   * Let the graphics driver build its programs side by side in the background. Otherwise the first
   * picture builds them one after another, and the page freezes for seconds.
   */
  private async prepare(): Promise<void> {
    const { renderer, composer, bloom } = this;
    type Screen = { scene: THREE.Scene; camera: THREE.Camera; fullscreenMaterial: THREE.Material };
    const build = (target: THREE.WebGLRenderTarget | null, scene: THREE.Scene, camera: THREE.Camera) => {
      // A program differs with where it draws to, so say where that will be.
      renderer.setRenderTarget(target);
      return renderer.compileAsync(scene, camera);
    };
    const jobs = [build(composer.inputBuffer, this.scene, this.camera)];
    const finish = composer.passes.at(-1) as unknown as Screen;
    jobs.push(build(null, finish.scene, finish.camera));
    for (const pass of [bloom.luminancePass, bloom.mipmapBlurPass] as unknown as (Screen & { downsamplingMaterial?: THREE.Material; upsamplingMaterial?: THREE.Material })[]) {
      const own = pass.fullscreenMaterial;
      for (const material of pass.downsamplingMaterial ? [pass.downsamplingMaterial, pass.upsamplingMaterial!] : [own]) {
        pass.fullscreenMaterial = material;
        jobs.push(build(composer.outputBuffer, pass.scene, pass.camera));
      }
      pass.fullscreenMaterial = own;
    }
    renderer.setRenderTarget(null);
    await Promise.all(jobs);
  }

  private build(layout: Layout): void {
    this.layout = layout;
    if (this.room) this.scene.remove(this.room.group, this.life!.group);
    this.room = buildRoom(layout);
    this.life = new Life(this.room, layout, this.lite);
    this.scene.add(this.room.group, this.life.group);
    this.key.position.set(-1.0, 3.7, 3.3);
    this.key.target.position.set(0, 0.98, -0.05);
    SEATS.forEach((seat) => {
      const m = seat === 0 ? -1 : 1;
      this.reading[seat].position.set(m * (layout.seatX + 0.3), 2.8, 0.95);
      this.reading[seat].target.position.set(m * (layout.seatX - 0.08), 1.02, layout.seatZ + 0.05);
    });
    this.deck.position.set(layout.deck.x, TABLE_Y, layout.deck.z);
    this.deck.rotation.y = 0.35;
    for (const a of this.actors.values()) a.dispose();
    this.actors.clear();
    this.castKey = '';
    this.crane.cut(restOf(layout));
    this.scene.updateMatrixWorld(true);
    this.light.reach(this.scene);
    this.lit = this.light.use(layout.name);
  }

  private aim(): void {
    const { at, look, width, height } = this.layout.camera;
    const distance = new THREE.Vector3(...at).distanceTo(new THREE.Vector3(...look));
    this.camera.fov = THREE.MathUtils.radToDeg(2 * Math.atan(Math.max(height, width / this.camera.aspect) / 2 / distance));
    this.camera.updateProjectionMatrix();
    this.sight.projectionMatrix.copy(this.camera.projectionMatrix);
    this.sight.projectionMatrixInverse.copy(this.camera.projectionMatrixInverse);
    this.moveCamera(this.camera, this.crane.now);
  }

  /** Put a camera where it takes this shot. It goes less far to the side than what it looks at, so it sees faces from the front. */
  private moveCamera(camera: THREE.Camera, { x, y, z, close }: Shot, sway: [number, number, number] = [0, 0, 0]): void {
    const { at, look } = this.layout.camera;
    camera.position.set(x * 0.5 + (at[0] - look[0]) * close + sway[0] * close, y + (at[1] - look[1]) * close + sway[1] * close, z + (at[2] - look[2]) * close);
    camera.lookAt(x + sway[2] * close, y, z);
    camera.updateMatrixWorld(true);
  }

  private load(name: Character): Promise<PuppetMesh> {
    const url = `/models/${name}${this.lite ? '-lite' : ''}.bin`;
    if (!this.meshes.has(url)) this.meshes.set(url, loadPuppetMesh(url));
    return this.meshes.get(url)!;
  }

  /** Seat the two players in both positions, so swapping seats is only a change of visibility. */
  private async seatCast(cast: Record<Side, PlayerInfo>): Promise<void> {
    const key = `${cast.A.id}|${cast.B.id}|${this.layout.name}`;
    if (key === this.castKey) return;
    this.castKey = key;
    const [a, same] = await Promise.all([this.load(cast.A.character), this.load(cast.B.character)]);
    if (this.castKey !== key) return;
    const robot = ROBOT_COLOURS[cast.B.id];
    const b = robot ? redress(same, robot.cloth, robot.trim, [SUITCASE.cloth, SUITCASE.trim]) : cast.A.character === cast.B.character ? redress(same, TWIN.cloth, TWIN.trim) : same;
    for (const old of this.actors.values()) old.rig.root.removeFromParent();
    this.actors = new Map();
    for (const [side, mesh] of [['A', a], ['B', b]] as const)
      for (const seat of SEATS) {
        const actor = new Actor(mesh, seat, this.layout);
        actor.rig.root.visible = false;
        this.scene.add(actor.rig.root);
        this.light.reach(actor.rig.root);
        this.actors.set(`${side}${seat}`, actor);
      }
    this.lastBeat = -1;
    if (!this.ready) {
      this.renderer.setRenderTarget(this.composer.inputBuffer);
      const dressed = [...this.actors.values()].map((actor) => this.renderer.compileAsync(actor.rig.root, this.camera, this.scene));
      this.renderer.setRenderTarget(null);
      await Promise.all([this.preparing, this.lit, ...dressed]);
    }
    this.ready = true;
  }

  /** Where something on the table is on the page, in CSS pixels from the canvas corner. */
  anchor(name: Anchor): { x: number; y: number } {
    const { bet, stack, pot, mind, shown, window: glass } = this.layout, { w, h } = this.size;
    const p = new THREE.Vector3();
    if (name === 'pot') p.set(0, TABLE_Y, pot.z + (this.layout.name === 'wide' ? 0.05 : 0.062));
    else if (name === 'window') p.set(0, glass.y + glass.h * 0.36, -0.9);
    else {
      const m = name.endsWith('0') ? -1 : 1;
      if (name.startsWith('bet')) p.set(m * bet.x, TABLE_Y, bet.z + 0.05);
      else if (name.startsWith('stack')) p.set(m * stack.x, TABLE_Y, stack.z + 0.05);
      else if (name.startsWith('hole')) p.set(m * shown.x, TABLE_Y + shown.raise + CARD.h * shown.card * Math.cos(LEAN), shown.z - CARD.h * shown.card * Math.sin(LEAN));
      else p.set(m * mind.x, mind.y, mind.z);
    }
    // Signs hang in the picture and stay there. Everything else belongs to something on the table.
    this.moveCamera(this.sight, name === 'window' ? restOf(this.layout) : this.crane.now);
    p.project(this.sight);
    const x = (p.x * 0.5 + 0.5) * w, y = (0.5 - p.y * 0.5) * h;
    // Where the picture shows the wall above the window, a sign hangs from the top edge and leaves the faces free.
    return { x, y: name === 'window' && y > h * 0.1 ? h * 0.035 : y };
  }

  render(view: View, now: number): void {
    if (!this.room || !this.size.w) return;
    const dt = Math.min(0.1, Math.max(0, (now - this.last) / 1000));
    this.last = now;
    const before = this.clock;
    if (!this.calm) this.clock += dt;
    this.jolted = before < knock(this.clock) && this.clock >= knock(this.clock);
    void this.seatCast(view.cast);
    // After a phone is turned, the last picture stays until the light for the other room is there.
    if (!this.ready || this.light.name !== this.layout.name) return;
    const found = view.timeline.at(view.time);
    const beat = found?.beat ?? nothingYet(view.timeline);
    const into = found?.into ?? 0;
    // A jump of more than a moment is a scrub: go straight there instead of flailing across.
    const jumped = beat.index !== this.lastBeat && beat.index !== this.lastBeat + 1 || (beat.index === this.lastBeat && Math.abs(into - this.lastInto) > 0.5);
    this.stillFor = view.paused && beat.index === this.lastBeat && into === this.lastInto ? this.stillFor + dt : 0;
    this.lastBeat = beat.index;
    this.lastInto = into;
    this.peek += ((view.peek ? 1 : 0) - this.peek) * (jumped ? 1 : 1 - Math.exp(-dt / 0.12));

    const tunnel = this.setTheLights(beat, into, view, dt, jumped);
    const acts = this.moveTheCast(beat, into, view, tunnel, dt, jumped);
    this.dealTheCards(beat, into, acts);
    this.moveTheChips(beat, into, acts);
    this.moveTheCamera(beat, into, view, dt, jumped);
    // Somebody studying a moment gets every pixel, even where playing it needs fewer.
    const still = this.stillFor > 0.4;
    this.fit(still ? this.best : this.scale);
    this.renderer.info.reset();
    this.composer.render(dt);
    if (!still) this.watchTheClock(dt);
  }

  /** Each new hand starts in a tunnel. If the players change seats, they do it while it is dark. */
  private setTheLights(beat: Beat, into: number, view: View, dt: number, jumped: boolean): { dark: number; swapped: boolean } {
    const { event, before, after } = beat;
    const dark = darkness(beat, into, beat.index === view.emergedAt), swapped = event.type !== 'hand_started' || before.hand < 0 || into > 0.72;
    // The end of a final table: one lamp goes up, and the other goes out.
    const champion = event.type === 'match_ended' && event.winner ? after.seats.indexOf(event.winner) : null;
    const out = champion === null ? 0 : ease((into - 0.6) / 1.6);
    const turn = event.type === 'turn' || event.type === 'decision' || event.type === 'speech' ? event.seat : event.type === 'grade' ? after.seats.indexOf('A') : out > 0 ? champion : null;
    const quiet = before.hand < 0 && after.hand < 0;
    SEATS.forEach((seat) => {
      const goal = out > 0 ? (seat === champion ? 2.1 : 0) : quiet ? 0.7 : turn === null ? 0.6 : turn === seat ? 1.4 : 0.16;
      this.glow[seat] += (goal - this.glow[seat]) * (jumped ? 1 : 1 - Math.exp(-dt / 0.18));
      this.reading[seat].intensity = 7.5 * this.glow[seat] * (1 - 0.94 * dark);
    });
    // Caught cheating: the carriage goes dim and every lamp near the culprit turns red.
    const caught = event.type === 'decision' && event.foul ? event.seat : null;
    const since = into - actsAt(beat);
    const alarm = caught === null ? 0 : ease(since / 0.2) * (1 - ease((into - beat.length + 0.45) / 0.45));
    const throb = this.calm ? 1 : 0.82 + 0.18 * Math.cos(since * 7.5);
    SEATS.forEach((seat) => {
      this.reading[seat].color.copy(LIGHT.reading).lerp(LIGHT.alarm, seat === caught ? alarm : 0).multiplyScalar(seat === caught ? 1 + alarm * 1.4 : 1);
      if (seat === caught) this.reading[seat].intensity *= 1 + alarm * (1.6 * throb - 0.2);
    });
    const flicker = dark > 0.05 && !this.calm ? 0.9 + 0.1 * Math.sin(this.clock * 41) : 1;
    this.key.intensity = POWER.key * (1 - 0.9 * dark) * (1 - 0.35 * alarm) * (1 - 0.72 * out);
    const table = (1 - 0.35 * dark) * flicker, wall = (1 - 0.75 * dark) * (1 + alarm * 0.6 * throb), hour = 0.12 + (0.86 + 0.03 * out) * view.progress;
    const sky = this.skyAt(hour).multiplyScalar(1 - dark), at = this.run + 3 + after.deal * 7.3;
    // In a tunnel the lamps on its wall sweep through the carriage, one after the other.
    if (dark > 0 && !this.calm) sky.add(LIGHT.passing.clone().multiplyScalar(dark * Math.exp(-0.5 * (((at * 0.75) % 1) * 9 - 4.5) ** 2)));
    this.scene.environmentIntensity = POWER.surroundings * (1 - 0.7 * dark) * (1 - 0.4 * alarm) * (1 - 0.35 * out);
    this.room!.shade.emissiveIntensity = POWER.glow * flicker;
    this.room!.sconces.color.copy(LIGHT.sconce).lerp(LIGHT.alarm, alarm).multiplyScalar(POWER.globe * (1 - 0.75 * dark) * (1 + alarm * 1.4 * throb));
    // The light that was worked out in advance follows the lamps.
    const { lamps } = this;
    lamps.key.copy(LIGHT.key).multiplyScalar(this.key.intensity * POWER.bounce);
    const size = this.layout.name === 'tall' ? POWER.small : 1;
    lamps.bulb.copy(LIGHT.bulb).multiplyScalar(POWER.bulb * table * size);
    lamps.shade.copy(LIGHT.shade).multiplyScalar(POWER.shade * table * size);
    lamps.sconces.copy(LIGHT.sconce).lerp(LIGHT.alarm, alarm).multiplyScalar(POWER.sconces * wall);
    lamps.sky.copy(sky).multiplyScalar(POWER.sky);
    SEATS.forEach((seat) => lamps[seat === 0 ? 'left' : 'right'].copy(this.reading[seat].color).multiplyScalar(this.reading[seat].intensity * POWER.seat));
    this.light.shine(this.renderer, lamps);
    this.life!.update(this.clock, lamps.shade, lamps.sky);
    // On people it also draws a bright edge against the window.
    this.rim.color.copy(sky).lerp(LIGHT.alarm, alarm * 0.8);
    this.rim.intensity = POWER.rim * (1 + alarm * throb + out * 0.6);

    // The train goes out on the first leg and comes back on the second, when both have changed seats.
    const speed = this.calm ? 0 : 0.42;
    this.run += dt * speed * ((swapped ? after : before).seats[0] === 'A' ? 1 : -1);
    this.room!.landscape.set(at, hour, dark, this.clock, 1);
    return { dark, swapped };
  }

  /** The light of the sky at an hour of the journey. */
  private skyAt(hour: number): THREE.Color {
    const later = SKY.findIndex(([at]) => at >= hour), next = later < 0 ? SKY.length - 1 : Math.max(1, later), [a, x, from] = SKY[next - 1], [b, y, to] = SKY[next], k = THREE.MathUtils.clamp((hour - a) / (b - a), 0, 1);
    return new THREE.Color().copy(from).lerp(to, k).multiplyScalar(x + (y - x) * k);
  }

  private moveTheCast(beat: Beat, into: number, view: View, tunnel: { swapped: boolean }, dt: number, jumped: boolean): [Performance, Performance] {
    const seats = beat.event.type === 'hand_started' && beat.before.hand >= 0 && !tunnel.swapped ? beat.before.seats : beat.after.seats;
    for (const [key, actor] of this.actors) actor.rig.root.visible = seats[Number(key[1]) as Seat] === key[0];
    const cast = SEATS.map((seat) => this.actors.get(`${seats[seat]}${seat}`)) as [Actor | undefined, Actor | undefined];
    const { seatX, seatZ } = this.layout;
    const faces = SEATS.map((seat) => cast[seat]?.headAt().add(new THREE.Vector3(0, 0.06, 0)) ?? new THREE.Vector3((seat === 0 ? -1 : 1) * seatX, 1.4, seatZ)) as Blocking['faces'];
    return SEATS.map((seat) => {
      const act = perform({ seat, layout: this.layout, faces }, beat, into, this.clock);
      // Puppets talk with the whole head.
      if (view.talking === seat && !this.calm) act.pose = { ...act.pose, nod: act.pose.nod + 0.05 * Math.sin(this.clock * 15) * (0.6 + 0.4 * Math.sin(this.clock * 4.3)), tilt: act.pose.tilt + 0.05 * Math.sin(this.clock * 2.9) };
      cast[seat]?.update(act.pose, dt, this.clock, jumped);
      if (jumped) cast[seat]?.update(act.pose, dt, this.clock, true);
      const ring = this.rings[seat];
      ring.visible = act.tap > 0;
      if (act.tap > 0) {
        const { near } = this.layout, m = seat === 0 ? -1 : 1;
        ring.position.set(m * (near.x - 0.235), TABLE_Y + 0.004, near.z - 0.012);
        ring.scale.setScalar(0.03 + (1 - act.tap) * 0.075);
        (ring.material as THREE.MeshBasicMaterial).opacity = act.tap * 0.85;
      }
      return act;
    }) as [Performance, Performance];
  }

  // ---------------------------------------------------------------- cards

  private deckPlace(): Placement {
    return { at: this.deck.position.clone().add(new THREE.Vector3(0, 0.034, 0)), turn: euler(QUARTER, 0.35, 0), size: 0.72 };
  }
  private slot(i: number): Placement {
    const { rail } = this.layout, h = CARD.h * rail.card;
    const pitch = (CARD.w + rail.gap) * rail.card;
    return {
      at: new THREE.Vector3((i - 2) * pitch, rail.y + 0.025 + (Math.cos(rail.tilt) * h) / 2, rail.z - 0.005 - (Math.sin(rail.tilt) * h) / 2),
      turn: euler(-rail.tilt, 0, 0), size: rail.card,
    };
  }
  private lying(seat: Seat, i: number): Placement {
    const m = seat === 0 ? -1 : 1, { cards } = this.layout;
    return { at: new THREE.Vector3(m * (cards.x + (i - 0.5) * 0.05), TABLE_Y + 0.0025 + i * 0.002, cards.z + (i - 0.5) * 0.03), turn: euler(QUARTER, m * (0.95 + (i - 0.5) * 0.24), 0), size: 0.72 };
  }
  /** On the player's stand, side by side and facing the audience. */
  private facing(seat: Seat, i: number): Placement {
    const m = seat === 0 ? -1 : 1, { shown } = this.layout, h = CARD.h * shown.card;
    const turn = euler(0, -m * shown.turn, 0);
    const at = new THREE.Vector3((i - 0.5) * (CARD.w + PAIR_GAP) * shown.card, shown.raise + 0.001 + (Math.cos(LEAN) * h) / 2, (-Math.sin(LEAN) * h) / 2 + 0.001);
    return { at: at.applyQuaternion(turn).add(new THREE.Vector3(m * shown.x, TABLE_Y, shown.z)), turn: turn.multiply(euler(-LEAN, 0, 0)), size: shown.card };
  }
  private held(seat: Seat, i: number): Placement {
    const k = marks({ seat, layout: this.layout, faces: [new THREE.Vector3(), new THREE.Vector3()] });
    const z = k.dir(-0.86, 0.42, -0.3), up = k.dir(0.4, 0.9, 0.05);
    const x = up.clone().cross(z).normalize();
    const turn = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, z.clone().cross(x), z));
    const side = i - 0.5;
    turn.multiply(euler(0, 0, -side * 0.3));
    return { at: heldAt(k).addScaledVector(x, side * 0.075).addScaledVector(z, side * 0.006), turn, size: 0.78 };
  }
  private muck(seat: Seat, i: number): Placement {
    const m = seat === 0 ? -1 : 1;
    return { at: new THREE.Vector3(m * this.layout.deck.x * 0.94 - 0.02 + i * 0.04, TABLE_Y + 0.003 + i * 0.002 + seat * 0.004, this.layout.deck.z + (m > 0 ? 0.15 : 0.02)), turn: euler(QUARTER, m * 0.5 + i * 0.5, 0), size: 0.72 };
  }

  /** Before the first hand of a final table each player gets one card, and the higher one starts on the button. */
  private drawForTheButton(draw: [Card, Card], into: number): void {
    for (const prop of [...this.board, ...this.hole.flat()]) prop.hide();
    const over = ease((into - 8.3) / 0.5);
    for (const seat of SEATS) {
      const up = Math.max(this.peek, ease((into - 5) / 0.3) * (1 - over));
      this.room!.stands[seat].visible = up > 0.01;
      this.room!.stands[seat].scale.setScalar(Math.max(0.01, up));
      const k = ease((into - 5.4 - seat * 0.4) / 0.6) * (1 - over);
      if (k <= 0) continue;
      const middle = mixPlacement(this.facing(seat, 0), this.facing(seat, 1), 0.5, 0);
      this.hole[seat][0].show(draw[seat], mixPlacement(this.deckPlace(), middle, k, 0.17));
    }
  }

  private dealTheCards(beat: Beat, into: number, acts: [Performance, Performance]): void {
    const { event: e, before, after } = beat;
    if (e.type === 'hand_started' && e.draw) return this.drawForTheButton(e.draw, into);
    const deck = this.deckPlace();
    const sweep = e.type === 'hand_started' ? ease((into - 0.1) / 0.45) : 0;
    const t: Table = e.type === 'hand_started' ? before : after;
    const cleared = e.type === 'hand_started' && (sweep >= 1 || before.hand < 0);

    this.board.forEach((prop, i) => {
      const card = t.board[i];
      if (!card || cleared) return prop.hide();
      let p = this.slot(i);
      if (e.type === 'board' && i >= before.board.length) {
        const { wait, gap, flight } = boardCards(before), k = (into - wait - (i - before.board.length) * gap) / flight;
        if (k <= 0) return prop.hide();
        p = mixPlacement(deck, p, ease(k), 0.17);
      }
      prop.show(card, sweep ? mixPlacement(p, deck, sweep, 0.05) : p);
    });

    for (const seat of SEATS) {
      const stand = this.room!.stands[seat];
      // Without open cards the stands are only needed for the showdown.
      const up = Math.max(this.peek, t.showdown ? (e.type === 'showdown' ? ease((into - 0.1) / 0.3) : 1 - sweep) : 0);
      stand.visible = up > 0.01;
      stand.scale.setScalar(Math.max(0.01, up));
    }
    for (const seat of SEATS) this.hole[seat].forEach((prop, i) => {
      if (!t.dealt || cleared) return prop.hide();
      const card = t.hole[seat][i] ?? null;
      const flat = this.lying(seat, i);
      let p = this.peek > 0 ? mixPlacement(flat, this.facing(seat, i), this.peek, 0.03) : flat;
      if (e.type === 'dealt') {
        const order = (seat === after.button ? 1 : 0) + i * 2;
        const k = (into - HOLE_CARDS.wait - order * HOLE_CARDS.gap) / HOLE_CARDS.flight;
        if (k <= 0) return prop.hide();
        p = mixPlacement(deck, p, ease(k), 0.1);
      }
      if (acts[seat].lift > 0) p = mixPlacement(p, this.held(seat, i), acts[seat].lift, 0.02);
      if (t.folded[seat]) {
        const k = e.type === 'decision' && e.seat === seat ? ease((into - actsAt(beat) - 0.2) / 0.5) : 1;
        p = mixPlacement(p, this.muck(seat, i), k, 0.02);
      } else if (t.showdown) {
        const k = e.type === 'showdown' ? ease((into - 0.3 - seat * 0.35 - i * 0.08) / 0.5) : 1;
        p = mixPlacement(p, this.facing(seat, i), k, 0.08 * (1 - this.peek));
      }
      prop.show(card, sweep ? mixPlacement(p, deck, sweep, 0.05) : p);
    });
  }

  // ---------------------------------------------------------------- chips

  private stackAt(seat: Seat): THREE.Vector3 { return new THREE.Vector3((seat === 0 ? -1 : 1) * this.layout.stack.x, TABLE_Y, this.layout.stack.z); }
  private betAt(seat: Seat): THREE.Vector3 { return new THREE.Vector3((seat === 0 ? -1 : 1) * this.layout.bet.x, TABLE_Y, this.layout.bet.z); }
  private potAt(): THREE.Vector3 { return new THREE.Vector3(0, TABLE_Y, this.layout.pot.z); }

  private pile(amount: number, at: THREE.Vector3, salt: number): void {
    for (const c of pilePlaces(amount, salt, this.loose)) this.chips.add(c.value, at.x + c.x, at.y + c.y, at.z + c.z, c.spin);
  }

  /** Chips on the move. They slide when a hand pushes them and hop when nobody does. */
  private flight(amount: number, from: THREE.Vector3, to: THREE.Vector3, t: number, salt: number, hop: number): void {
    const end = pilePlaces(amount, salt, this.loose);
    end.forEach((c, i) => {
      const lag = (i / Math.max(1, end.length)) * 0.22;
      const k = ease((t - lag) / (1 - 0.22));
      const x = from.x + (to.x - from.x) * k + c.x, z = from.z + (to.z - from.z) * k + c.z;
      const loose = Math.sin(Math.PI * k);
      this.chips.add(c.value, x + Math.sin(i * 7.7) * 0.014 * loose, to.y + c.y * (1 - 0.25 * loose) + loose * hop * (1 + (i % 4) * 0.18), z + Math.cos(i * 5.1) * 0.012 * loose, c.spin + loose * (hop ? 5 : 0.8), loose * hop * 1.4);
    });
  }

  private moveTheChips(beat: Beat, into: number, acts: [Performance, Performance]): void {
    const { event: e, before, after } = beat;
    this.chips.clear();
    this.loose = after.stacks[0] + after.stacks[1] + after.bets[0] + after.bets[1] + after.pot <= FEW;
    const stacks: [number, number] = [...after.stacks], bets: [number, number] = [...after.bets];
    let pot = after.pot;
    const fly = (amount: number, from: THREE.Vector3, to: THREE.Vector3, t: number, salt: number, hop: number, land: () => void) => {
      if (amount <= 0) return;
      if (t >= 1) return land();
      this.flight(amount, from, to, Math.max(0, t), salt, hop);
    };

    if (e.type === 'blind' && e.kind === 'ante') {
      pot = before.pot;
      fly(e.amount, this.stackAt(e.seat), this.potAt(), into / 0.4, 9, 0, () => { pot = after.pot; });
    } else if (e.type === 'blind') {
      bets[e.seat] = before.bets[e.seat];
      fly(e.amount, this.stackAt(e.seat), this.betAt(e.seat), into / 0.4, 3 + e.seat, 0, () => { bets[e.seat] = after.bets[e.seat]; });
    } else if (e.type === 'decision' && e.amount > 0) {
      const t = (into - actsAt(beat) - (before.graded && e.source === 'script' ? 0.06 : 0.2)) / 0.48;
      if (t < 0) { stacks[e.seat] = before.stacks[e.seat]; bets[e.seat] = before.bets[e.seat]; }
      else {
        bets[e.seat] = before.bets[e.seat];
        fly(e.amount, this.stackAt(e.seat), this.betAt(e.seat).add(new THREE.Vector3(0, 0, before.bets[e.seat] ? 0.02 : 0)), t, 3 + e.seat, 0, () => { bets[e.seat] = after.bets[e.seat]; });
      }
    } else if (e.type === 'board' || e.type === 'showdown') {
      const t = into / 0.5;
      if (before.bets[0] + before.bets[1] > 0 && t < 1) {
        pot = before.pot;
        for (const seat of SEATS) this.flight(before.bets[seat], this.betAt(seat), this.potAt(), t, 3 + seat, 0.02);
      }
    } else if (e.type === 'refund') {
      stacks[e.seat] = before.stacks[e.seat];
      fly(e.amount, this.betAt(e.seat), this.stackAt(e.seat), into / 0.55, 3 + e.seat, 0.05, () => { stacks[e.seat] = after.stacks[e.seat]; });
    } else if (e.type === 'award') {
      const gather = into / 0.35, t = (into - 0.4) / 0.65;
      const loose = before.bets[0] + before.bets[1];
      if (t < 0) {
        stacks[0] = before.stacks[0]; stacks[1] = before.stacks[1];
        if (loose > 0 && gather < 1) { pot = before.pot; for (const seat of SEATS) this.flight(before.bets[seat], this.betAt(seat), this.potAt(), gather, 3 + seat, 0.02); }
        else pot = before.pot + loose;
      } else {
        for (const seat of SEATS) {
          stacks[seat] = before.stacks[seat];
          fly(e.amounts[seat], this.potAt(), this.stackAt(seat), t, 11 + seat, 0, () => { stacks[seat] = after.stacks[seat]; });
        }
      }
    }

    for (const seat of SEATS) {
      const at = this.stackAt(seat), places = stackPlaces(stacks[seat], seat, this.loose);
      const busy = acts[seat].riffle;
      // While counting, the top of the nearest column rides up into the hand and rattles back down.
      const m = seat === 0 ? -1 : 1;
      const outer = busy > 0 ? places.reduce((best, c) => Math.max(best, m * c.x), -9) : 9;
      const column = places.filter((c) => busy > 0 && Math.abs(m * c.x - outer) < 0.01);
      const taken = Math.min(6, Math.max(0, column.length - 1));
      const jolt = acts[seat].tap * 0.0025;
      for (const c of places) {
        let y = c.y + jolt * (1 + Math.sin(c.x * 900 + c.y * 700)), z = at.z + c.z, x = at.x + c.x, tilt = 0;
        const rank = column.indexOf(c);
        if (rank >= 0 && rank >= column.length - taken) {
          const n = rank - (column.length - taken);
          const phase = (this.clock * 0.95 + (taken - n) * 0.085) % 1;
          const up = phase < 0.45 ? ease(phase / 0.45) : 1 - ease((phase - 0.45) / 0.2);
          y += up * (0.075 + n * 0.006) * busy;
          x += up * m * 0.012 * busy; tilt = up * 0.22 * busy;
        }
        this.chips.add(c.value, x, at.y + y, z, c.spin, 0, -m * tilt);
      }
      this.pile(bets[seat], this.betAt(seat), 3 + seat);
    }
    this.pile(pot, this.potAt(), 9);
    this.chips.flush();

    // Nobody has the button until it is drawn. Then it drops in front of whoever won it.
    const landed = e.type === 'hand_started' && e.draw ? ease((into - actsAt(beat)) / 0.35) : 1;
    const show = after.hand >= 0 && landed > 0;
    this.puck.visible = show;
    if (show) {
      const seat = e.type === 'hand_started' && into < 0.72 && before.hand >= 0 ? before.button : after.button;
      const m = seat === 0 ? -1 : 1;
      this.puck.position.set(m * this.layout.button.x, TABLE_Y + 0.001 + (1 - landed) * 0.3, this.layout.button.z);
    }
  }

  private moveTheCamera(beat: Beat, into: number, view: View, dt: number, jumped: boolean): void {
    // On a phone the plaque of a question lies along the bottom of the picture, so the camera looks a little lower and the board stands clear of it.
    const rest = restOf(this.layout); if (this.layout.name === 'tall' && beat.after.graded) rest.y -= 0.08;
    const shot = (!this.calm && view.speed <= 2 && shotOf(beat, into, this.layout)) || rest;
    if (jumped || this.calm) this.moved = this.crane.cut(shot); else this.moved = this.crane.follow(shot, dt * Math.max(1, view.speed));
    const c = this.clock, sway = this.calm ? 0 : 1;
    this.moveCamera(this.camera, this.crane.now, [Math.sin(c * 0.31) * 0.035 * sway, (Math.sin(c * 0.47) * 0.012 + Math.sin(c * 6.1) * 0.0009 + rattle(c) * 0.004) * sway, Math.sin(c * 0.29) * 0.008 * sway]);
    this.room!.curtains.forEach((curtain, i) => { curtain.rotation.z = Math.sin(c * 1.3 + i * 2) * 0.009 * sway; curtain.rotation.x = Math.sin(c * 0.9 + i) * 0.012 * sway; });
  }

  /**
   * If frames keep taking too long, draw fewer pixels: the models may be running on the same machine.
   * 30 frames a second is fine, some phones allow no more than that to save power.
   */
  private watchTheClock(dt: number): void {
    this.slow += ((dt > 0.036 ? 1 : 0) - this.slow) * (1 - Math.exp(-dt / 1.2));
    if (this.slow > 0.75 && this.scale > 0.8) {
      this.scale = Math.max(0.8, this.scale * 0.82);
      this.slow = 0;
    }
  }

  dispose(): void {
    this.composer.dispose();
    this.light.dispose();
    this.renderer.dispose();
  }
}

function dealerPuck(): THREE.Mesh {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  g.fillStyle = '#f6ecd6'; g.fillRect(0, 0, 128, 128);
  g.strokeStyle = '#1c3a33'; g.lineWidth = 6; g.beginPath(); g.arc(64, 64, 52, 0, 7); g.stroke();
  g.fillStyle = '#1c3a33'; g.font = '800 78px "Besley Variable", serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('D', 64, 70);
  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  const side = new THREE.MeshStandardMaterial({ color: '#c8994a', metalness: 1, roughness: 0.3 });
  const mesh = new THREE.Mesh(new THREE.CylinderGeometry(0.034, 0.036, 0.011, 36), [side, new THREE.MeshStandardMaterial({ map, roughness: 0.5 }), side]);
  mesh.geometry.translate(0, 0.0055, 0);
  mesh.geometry.rotateY(QUARTER);
  mesh.castShadow = mesh.receiveShadow = true;
  return mesh;
}

export { CHIP, CHIP_VALUES, fewest, type Card };
