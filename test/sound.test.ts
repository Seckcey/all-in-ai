import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BASELINE_ID, SHARP_ID } from '../shared/players.ts';
import type { MatchSettings } from '../shared/protocol.ts';
import { cuesOf, LEVEL } from '../web/src/sound/cues.ts';
import { castVoices, Speaker, spoken, type Moment } from '../web/src/sound/speech.ts';
import { SOUNDS, type SoundName } from '../web/src/sound/synth.ts';
import { actsAt, darkness, Timeline } from '../web/src/replay/timeline.ts';
import { finalWith, open, settings, tempDir, until } from './helpers.ts';

test('every sound is clean: no cracks, nothing broken up, and the train goes round without a seam', () => {
  for (const [name, makers] of Object.entries(SOUNDS)) for (const [i, make] of makers.entries()) {
    const x = make(), loop = name === 'train' || name === 'tunnel';
    let most = 0, middle = 0, step = 0;
    for (let n = 0; n < x.length; n++) { most = Math.max(most, Math.abs(x[n])); middle += x[n] / x.length; if (n) step += Math.abs(x[n] - x[n - 1]) / x.length; }
    assert.ok(most > 0.9 && most <= 1, `${name} ${i} is ${most} loud`);
    assert.ok(Math.abs(middle) < 0.02, `${name} ${i} is off centre by ${middle}`);
    if (loop) assert.ok(Math.abs(x[0] - x[x.length - 1]) < step * 8, `${name} can be heard starting over`);
    else assert.ok(Math.abs(x[0]) < 0.01 && Math.abs(x[x.length - 1]) < 0.001, `${name} ${i} starts or ends with a crack`);
  }
  assert.deepEqual(SOUNDS.chipsSome[0](), SOUNDS.chipsSome[0](), 'the same sound every time');
  assert.notDeepEqual(SOUNDS.chipsSome[0](), SOUNDS.chipsSome[1](), 'but another take is another sound');
});

async function played(of: MatchSettings): Promise<Timeline> {
  const { dir, clean } = tempDir(), { store, table } = open(dir), match = store.create(of, 'sound');
  table.wake();
  await until(() => match.isOver, 'the match ends', 30_000);
  const line = new Timeline(match.events, match.settings.stack);
  clean();
  return line;
}

test('whatever moves on the table can be heard, while it moves', async () => {
  const heard = new Set<SoundName>(), chips = /^(chips|rake)/;
  for (const line of [await played(settings(finalWith(20))), await played(settings({ players: { A: BASELINE_ID, B: SHARP_ID }, pairs: 6 }))]) for (const beat of line.beats) for (const peek of [true, false]) {
    const { event: e, before, length } = beat, cues = cuesOf(beat, peek), names = cues.map((c) => c.sound);
    for (const c of cues) {
      heard.add(c.sound);
      assert.ok(c.at >= 0 && c.at < length, `${c.sound} at ${c.at} s would come after ${e.type} is over`);
      assert.ok(c.loud > 0 && c.loud <= 1.2 && Math.abs(c.side) <= 1);
    }
    assert.deepEqual(cues, [...cues].sort((a, b) => a.at - b.at));
    if (e.type === 'decision') {
      assert.equal(names.some((n) => chips.test(n)), e.amount > 0, 'chips sound when chips move, and only then');
      assert.equal(names.includes('alarm'), !!e.foul);
      assert.equal(names.includes('fold'), e.action === 'fold');
      // Nothing may give a move away before it is made.
      for (const c of cues) if (chips.test(c.sound) || ['fold', 'sleeve', 'drum', 'alarm'].includes(c.sound)) assert.ok(c.at >= actsAt(e));
    }
    if (e.type === 'blind' || e.type === 'award' || e.type === 'refund') assert.ok(names.some((n) => chips.test(n)));
    if (e.type === 'board') assert.equal(names.filter((n) => n === 'flick').length, e.cards.length);
    if (e.type === 'dealt') assert.equal(names.filter((n) => n === 'flick').length, 4);
    if (e.type === 'hand_started') assert.equal(darkness(beat, 0.8, false) > 0.9, before.hand >= 0, 'a tunnel between two hands');
  }
  for (const name of ['whistle', 'drum', 'alarm', 'shutdown', 'fanfare', 'farewell', 'sign', 'chime'] as const) assert.ok(heard.has(name), `${name} is never heard`);
  for (const name of Object.keys(SOUNDS)) assert.ok(LEVEL[name as SoundName] > 0);
});

test('thoughts are read out the way a person would say them', () => {
  for (const [written, said] of [
    ['AQo is a strong hand heads-up, I should raise for value.', 'ace queen offsuit is a strong hand heads-up, I should raise for value.'],
    ['Q3 suited is playable on the button', 'queen three suited is playable on the button'],
    ['K9s vs 3BB, pot odds 3:1', 'king nine suited against 3 big blinds, pot odds 3 to 1'],
    ['I have J-high & a pair of Qs', 'I have jack-high and a pair of queens'],
    ['Holding A♠ 10♥ here', 'Holding ace of spades ten of hearts here'],
    ['Ah Kd is great', 'ace of hearts, king of diamonds is great'],
    ['Pocket AA or KK 😀', 'Pocket aces or kings'],
    ['As the board pairs, I call. Ah well, 80% to win.', 'As the board pairs, I call. Ah well, 80% to win.'],
    ['I am in the BB with a gutshot; free card is best here.', 'I am in the big blind with a gutshot; free card is best here.'],
    ['AI models at a table', 'AI models at a table'],
  ]) assert.equal(spoken(written), said);
  for (const code of ['<script>table.stacks = [400, 0]</script>', '{"action": "fold"}', 'reveal(cards)', '<speak>hello</speak>']) assert.equal(spoken(code), '');
  assert.ok(spoken('very long '.repeat(90)).length <= 220);
});

const voice = (name: string, localService = true, lang = 'en-US') => ({ name, lang, localService });
test('only voices that live on this device are used, and two players get two of them', () => {
  const windows = [voice('Microsoft David - English (United States)'), voice('Microsoft Mark - English (United States)'), voice('Microsoft Zira - English (United States)'), voice('Google US English', false), voice('Microsoft Ava Online (Natural)', false)];
  const [fox, llama] = castVoices(windows, ['fox', 'llama'])!;
  assert.match(fox.name, /David|Mark/);
  assert.match(llama.name, /Zira/);
  const [a, b] = castVoices(windows, ['fox', 'badger'])!;
  assert.notEqual(a, b);
  assert.equal(castVoices([voice('Google US English', false), voice('Google UK English Male', false, 'en-GB')], ['fox', 'llama']), null, 'nothing is sent to an online voice');
  assert.equal(castVoices([voice('Anna', true, 'de-DE')], ['fox', 'llama']), null);
  assert.deepEqual(castVoices([voice('Zarvox'), voice('Bubbles'), voice('Samantha')], ['fox', 'llama'])!.map((v) => v.name), ['Samantha', 'Samantha']);
});

test('the move waits for the voice, but never for one that hangs', async () => {
  const line = await played(settings(finalWith(20))), beat = line.beats.find((b) => b.event.type === 'decision' && b.event.thought)!, { seq } = beat.event;
  type Words = { text: string; onstart?: () => void; onend?: () => void; onerror?: () => void };
  const asked: Words[] = [];
  let cancelled = 0;
  (globalThis as Record<string, unknown>).SpeechSynthesisUtterance = class { text: string; constructor(text: string) { this.text = text; } };
  const speaker = new Speaker({ getVoices: () => [voice('David'), voice('Zira')], speak: (w: Words) => { asked.push(w); }, cancel: () => { cancelled++; } } as unknown as SpeechSynthesis);
  const at = (more: Partial<Moment> = {}): Moment => ({ match: 'm', beat, into: 0.5, playing: true, speed: 1, peek: true, hurried: false, cast: ['fox', 'llama'], ...more });
  const e = beat.event as Extract<typeof beat.event, { type: 'decision' }>;

  for (const quiet of [{ into: 0.05 }, { playing: false }, { speed: 4 }, { peek: false }, { hurried: true }, { into: actsAt(e) }]) { assert.equal(speaker.follow(at(quiet), 1000), null); assert.equal(asked.length, 0, JSON.stringify(quiet)); }
  assert.equal(speaker.follow(at(), 1100), seq, 'the move waits');
  assert.equal(speaker.talking, null, 'nobody moves its head before it can be heard');
  asked[0].onstart!();
  assert.equal(speaker.talking, e.seat);
  assert.equal(speaker.follow(at({ into: 2 }), 2600), seq);
  asked[0].onend!();
  assert.equal(speaker.follow(at({ into: 2 }), 2700), null, 'and goes on as soon as it is over');
  assert.equal(asked.length, 1, 'nothing is said twice');

  // Stopping in the middle: it is said again from the start, because half a sentence helps nobody.
  speaker.follow(at({ into: 0.3 }), 1e6);
  assert.equal(speaker.follow(at({ into: 0.5, playing: false }), 1e6 + 100), null);
  assert.equal(cancelled, 1);
  asked[1].onerror!();
  assert.equal(speaker.follow(at({ into: 0.5 }), 1e6 + 300), seq);
  assert.equal(asked.length, 3);
  // This one never starts.
  assert.equal(speaker.follow(at({ into: 0.6 }), 1e6 + 2400), null);
  assert.equal(speaker.follow(at({ into: 0.7 }), 1e6 + 2500), null);
  // Neither does this one ever say that it is over.
  speaker.follow(at({ into: 0.25 }), 2e6); asked[3].onstart!();
  assert.equal(speaker.follow(at({ into: 0.6 }), 2e6 + 3900), seq);
  assert.equal(speaker.follow(at({ into: 0.6 }), 2e6 + 60_000), null);
  assert.equal(speaker.talking, null);
});
