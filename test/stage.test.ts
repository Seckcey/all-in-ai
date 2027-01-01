import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import type { MatchEvent } from '../shared/protocol.ts';
import { room, LAYOUTS } from '../tools/light/scene.ts';
import { actsAt, Timeline } from '../web/src/replay/timeline.ts';
import { Crane, restOf, shotOf } from '../web/src/stage/camera.ts';
import { LAMPS, pack, POINTS, unpack, type LightHeader } from '../web/src/stage/light.ts';
import { rattle } from '../web/src/stage/life.ts';
import { finalWith, open, settings, tempDir, until } from './helpers.ts';

test('the light was worked out for the room as it is', () => {
  for (const layout of LAYOUTS) {
    const file = (kind: string) => new URL(`../web/public/light/${layout.name}.${kind}`, import.meta.url), data = readFileSync(file('bin'));
    const length = data.readUInt32LE(0), header = JSON.parse(data.toString('utf8', 4, 4 + length)) as LightHeader;
    assert.ok(existsSync(file('webp')));
    assert.equal(header.room, room(layout).room, `the ${layout.name} room or its lamps have changed: run "npm run light"`);
    assert.deepEqual([header.sheet.length, header.points.length, data.length - 4 - length], [LAMPS.length, LAMPS.length, LAMPS.length * 3 * POINTS * 4]);
  }
});

test('light comes out of its packing as it went in', () => {
  for (const light of [0, 0.001, 0.3, 4]) assert.ok(Math.abs(unpack(pack(light, 4), 4) - light) < 1e-9);
  assert.equal(pack(9, 4), 1, 'the few points that are brighter than the rest become white');
});

/** A whole final table, which ends with everything in the middle. */
async function played(): Promise<Timeline> {
  const { dir, clean } = tempDir(), { store, table } = open(dir), match = store.create(settings(finalWith(10)), 'camera');
  table.wake();
  await until(() => match.isOver, 'the match ends', 30_000);
  const line = new Timeline(match.events, match.settings.stack);
  clean();
  return line;
}

test('the camera goes in when all chips are at stake, and stays back the rest of the time', async () => {
  const line = await played();
  for (const layout of LAYOUTS) {
    const seen = new Map<MatchEvent['type'], number>();
    for (const beat of line.beats) {
      for (const into of [0, beat.length * 0.5, beat.length - 0.01]) {
        const shot = shotOf(beat, into, layout);
        if (!shot) continue;
        seen.set(beat.event.type, (seen.get(beat.event.type) ?? 0) + 1);
        assert.ok(shot.close >= 0.6 && shot.close < 1, 'close enough to matter, but never so close that cards are cut off');
      }
      const { event: e, before } = beat;
      if (e.type === 'hand_started' || e.type === 'dealt' || e.type === 'blind') assert.equal(shotOf(beat, 0.5, layout), null);
      if (e.type === 'board' && !before.stacks.includes(0)) assert.equal(shotOf(beat, 0.5, layout), null, 'an ordinary card');
      if (e.type === 'match_ended') {
        const winner = beat.after.seats.indexOf(e.winner!), before = line.beats[beat.index - 1];
        for (const shot of [shotOf(beat, 0, layout)!, shotOf(beat, actsAt(beat) + 0.1, layout)!]) assert.equal(Math.sign(shot.x), winner ? 1 : -1, 'on the winner');
        if (before.before.showdown) assert.equal(Math.sign(shotOf(before, 0.1, layout)!.x), winner ? 1 : -1, 'and already there before the celebration');
      }
    }
    assert.ok(seen.has('match_ended') && (seen.has('showdown') || seen.has('decision')), [...seen.keys()].join());
  }
});

test('the camera does not give an all-in away before the chips move', async () => {
  const line = await played(), [layout] = LAYOUTS;
  for (const beat of line.beats) {
    const { event: e, before, after } = beat;
    if (e.type !== 'decision' || e.foul || before.stacks.includes(0) || before.toCall >= before.stacks[e.seat]) continue;
    assert.equal(shotOf(beat, actsAt(beat) - 0.05, layout), null);
    assert.equal(!!shotOf(beat, actsAt(beat) + 0.05, layout), after.stacks.includes(0) && !after.folded.includes(true) && e.amount > 0);
  }
});

test('somebody caught cheating gets a close-up, once the sign comes down', async () => {
  const line = await played(), beat = line.beats.find((b) => b.event.type === 'decision' && !b.before.stacks.includes(0) && !b.after.stacks.includes(0))!;
  if (beat.event.type !== 'decision') return;
  const e = { ...beat.event, foul: { kind: 'peek' as const, quote: 'x' } }, caught = { ...beat, event: e, length: beat.length + 3 };
  assert.equal(Math.sign(shotOf(caught, actsAt(caught) + 0.5, LAYOUTS[0])!.x), e.seat ? 1 : -1);
  assert.equal(shotOf(caught, caught.length - 0.1, LAYOUTS[0]), null, 'and it is over in time for the next move');
});

test('the camera is on the winner for its speech, and stays there for the end of a final table', async () => {
  const { dir, clean } = tempDir(), { store, table } = open(dir), match = store.create(settings({ ...finalWith(20), talk: true }), 'speech');
  table.wake();
  await until(() => match.isOver, 'the match ends', 30_000);
  clean();
  const line = new Timeline(match.events, 20), [speech, end] = line.beats.slice(-2);
  assert.equal(speech.event.type, 'speech');
  for (const layout of LAYOUTS) {
    const shots = [0, speech.length / 2, speech.length - 0.01].map((into) => shotOf(speech, into, layout)!);
    assert.ok(shots.every((s) => Math.sign(s.x) === Math.sign(shotOf(end, 0, layout)!.x)));
  }
});

test('the camera arrives without swinging past, on slow and fast computers alike', () => {
  const from = restOf(LAYOUTS[0]), to = { x: 0.5, y: 1.2, z: 0, close: 0.64 };
  const ends = [1 / 120, 1 / 20].map((dt) => {
    const crane = new Crane(from);
    let last = crane.now.close;
    for (let t = 0; t < 0.5 - 1e-9; t += dt) { crane.follow(to, dt); assert.ok(crane.now.close <= last + 1e-9 && crane.now.close >= to.close); last = crane.now.close; }
    const half = crane.now.close;
    for (let i = 0; i < 2000; i++) crane.follow(to, dt);
    assert.deepEqual(crane.now, to);
    assert.equal(crane.follow(to, dt), false, 'and then it stands still');
    return half;
  });
  assert.ok(Math.abs(ends[0] - ends[1]) < 0.002, ends.join(' and '));
});

test('the carriage knocks now and then, and stands still without a clock', () => {
  const knocks = Array.from({ length: 6000 }, (_, i) => Math.abs(rattle(i / 50)));
  assert.equal(rattle(0), 0);
  assert.ok(Math.max(...knocks) > 0.5 && Math.max(...knocks) <= 1);
  assert.ok(knocks.filter((k) => k > 0.1).length < knocks.length / 5, 'most of the time it runs smoothly');
});
