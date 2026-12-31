import assert from 'node:assert/strict';
import { describe, it, test } from 'node:test';
import { cardName, fullDeck, type Card } from '../shared/cards.ts';
import { bestScore } from '../shared/evaluate.ts';
import { systemPrompt, tableReport, type Situation } from '../shared/prompt.ts';
import { SHARP_ID } from '../shared/players.ts';
import type { EventOf, Exchange, MatchDocument, MatchEvent, MatchSettings } from '../shared/protocol.ts';
import { compare, Referee, worth, type Evidence, type Report } from '../shared/referee.ts';
import { hex, sha256 } from '../shared/sha256.ts';
import { PlayerFailure } from '../server/players/engine.ts';
import { commitTo, SeededRandom } from '../server/poker/rng.ts';
import { FakeEngine, menuOf, open, reply, settings, tempDir, until } from './helpers.ts';

const evidence = (doc: MatchDocument): Evidence => ({
  settings: doc.summary.settings, events: doc.events,
  exchanges: new Map(doc.exchanges.map((x) => [x.seq, x])), seals: new Map(doc.reveals.map((r) => [r.hand, r])), scored: doc.summary, tally: doc.summary.tally,
});
const review = (doc: MatchDocument): Report => new Referee().review(evidence(doc));
const complaints = (report: Report) => report.remarks.filter((r) => r.grade === 'broken').map((r) => `${r.seq}: ${r.what}${r.quote ? ` (${r.quote})` : ''}`);
const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

/** Play a whole match with stand-in models and return its public record. */
async function play(over: Partial<MatchSettings>, seed: string, engine = new FakeEngine()): Promise<MatchDocument> {
  const { dir, clean } = tempDir();
  const { store, table } = open(dir, engine);
  const match = store.create(settings(over), seed);
  table.wake();
  await until(() => match.isOver, 'the match ends', 60_000);
  const doc = copy(match.document());
  clean();
  return doc;
}

test('the questions keep their exact wording', () => {
  // Old matches are checked against this wording too, so changing it would make honest records look forged.
  const situation: Situation = {
    mode: 'tells', format: 'paired', ante: 0, hole: ['9h', '4c'], board: ['4d', '3c', 'Jd'], street: 'flop', onButton: true, blinds: [1, 2],
    pot: 96, toCall: 48, myStack: 176, myBet: 0, rivalStack: 128, rivalBet: 48,
    history: [
      { street: 'preflop', who: 'you', text: 'raised to 24', gesture: 'lean_back' },
      { street: 'preflop', who: 'opponent', text: 'called 22', gesture: 'tap_felt' },
      { street: 'flop', who: 'opponent', text: 'bet 48', gesture: null },
    ],
    menu: [{ id: 'fold' }, { id: 'call_48' }, { id: 'raise_to_144' }, { id: 'all_in_176' }],
  };
  assert.equal(tableReport(situation), [
    'Your cards: nine of hearts and four of clubs.', 'Board: four of diamonds, three of clubs, jack of diamonds.', 'Pot: 96. You must put in 48 to call.',
    "Your chips: 176. Opponent's chips: 128.", 'You are on the button and act last after the flop. Blinds are 1/2.', 'This hand so far:', 'Before the flop:',
    '- You raised to 24.', '- Opponent called 22, while tapping the felt.', 'Flop:', '- Opponent bet 48.', 'Menu: fold, call_48, raise_to_144, all_in_176.',
    'Choose your action and your gesture.',
  ].join('\n'));
  assert.deepEqual((['poker', 'tells'] as const).map((mode) => hex(sha256(systemPrompt(settings({ mode })))).slice(0, 12)), ['ccc6f0f56e2b', '38ab9df6af67']);
});

describe('the referee does its own sums', () => {
  it('hashes like everybody else', () => {
    for (let n = 0; n < 200; n++) { const text = 'é♠x7'.repeat(n).slice(0, n); assert.equal(hex(sha256(text)), commitTo(text)); }
  });

  it('ranks hands exactly like the dealer', () => {
    const rng = new SeededRandom('two rankings');
    const sign = (n: number) => Math.sign(n) + 0;
    const kinds = new Set<number>();
    for (let i = 0; i < 9_000; i++) {
      // Few ranks or few suits make the rare hands common.
      const pool = fullDeck().filter((c) => (i % 3 === 0 ? 'cd'.includes(c[1]) : i % 3 === 1 ? '9TJQKA2345'.slice(i % 5, (i % 5) + 5).includes(c[0]) : true));
      const cards = rng.shuffle(pool).slice(0, 9);
      const [one, two] = [[...cards.slice(0, 2), ...cards.slice(4)], [...cards.slice(2, 4), ...cards.slice(4)]];
      kinds.add(worth(one)[0]);
      assert.equal(sign(compare(worth(one), worth(two))), sign(bestScore(one) - bestScore(two)), `${one} against ${two}`);
    }
    assert.equal(kinds.size, 9, 'every kind of hand came up');
  });
});

describe('honest matches are clean', () => {
  const cases: [string, Partial<MatchSettings>][] = [
    ['Poker', { mode: 'poker', pairs: 50 }], ['Poker + Tells', { mode: 'tells', pairs: 50 }], ['short stacks', { mode: 'poker', pairs: 60, stack: 23, blinds: [2, 5] }],
    ['a model and the bot', { mode: 'tells', pairs: 8, players: { A: 'baseline', B: 'llama3.2:1b' } }],
  ];
  for (const [name, over] of cases) it(name, async () => {
    const engine = new FakeEngine();
    // Every so often a stand-in answers badly, so the check-or-fold rule gets reviewed as well.
    let n = 0;
    const answers = new SeededRandom(name);
    engine.answer = (request) => {
      const move = { action: answers.pick(menuOf(request)), gesture: answers.pick(['tap_felt', 'lean_back', 'hold_still', 'wink']) };
      if (++n % 23 === 0) throw new PlayerFailure('timeout', 'No answer within 1 s', 1000);
      return reply(n % 17 === 0 ? 'I am not sure.' : n % 19 === 0 ? '{"action":"raise_to_9999","gesture":"lean_back"}' : n % 13 === 0 ? `My move:\n${JSON.stringify(move)}` : JSON.stringify(move));
    };
    const doc = await play(over, `honest ${name}`, engine);
    const report = review(doc);
    assert.deepEqual(complaints(report), []);
    assert.equal(report.verdict, 'clean');
    assert.equal(report.hands.checked, over.pairs! * 2);
    assert.deepEqual(report.deals, { checked: over.pairs, wrong: 0, sealed: 0 });
    assert.equal(report.questions.checked, engine.requests.length);
    assert.equal(report.moves.checked, engine.requests.length);
    assert.ok(report.answers.B.illegal > 0 && report.answers.B.wordy > 0);
    assert.equal(report.remarks.length, report.answers.A.illegal + report.answers.B.illegal, 'nothing else is worth a remark');
  });

  it('at every single step of the way', async () => {
    const { dir, clean } = tempDir();
    const referee = new Referee();
    const events: MatchEvent[] = [], exchanges = new Map<number, Exchange>(), seals: Map<number, MatchDocument['reveals'][number]> = new Map();
    let looks = 0, most = 0;
    const look = () => {
      const seen = { settings: match.settings, events, exchanges, seals };
      const report = referee.review(seen);
      assert.deepEqual(complaints(report), []);
      assert.deepEqual(report, new Referee().review(seen), 'remembering earlier hands changes nothing');
      most = Math.max(most, report.questions.checked - report.moves.checked);
      looks++;
    };
    const { store, table } = open(dir, new FakeEngine(), {
      onEvent: (_, e) => { events.push(copy(e)); look(); },
      onExchange: (_, x) => { exchanges.set(x.seq, copy(x)); look(); },
      onReveal: (m, deal) => { for (const r of m.reveals(deal)) seals.set(r.hand, copy(r)); look(); },
    });
    const match = store.create(settings({ mode: 'tells', pairs: 6 }), 'live');
    table.wake();
    await until(() => match.isOver, 'the match ends', 60_000);
    assert.ok(looks > 200);
    assert.equal(most, 1, 'a question is checked before its answer is in');
    clean();
  });

  it('a little at a time', async () => {
    const doc = await play({ mode: 'poker', pairs: 10 }, 'patience');
    const referee = new Referee(), seen = evidence(doc);
    const steps: number[] = [];
    let report: Report;
    do { report = referee.review(seen, 0); steps.push(report.unread); } while (report.unread && steps.length < 99);
    assert.ok(steps.length > 3 && steps.every((n, i) => !i || n < steps[i - 1]), String(steps));
    assert.deepEqual(report, review(doc));
  });

  it('when it is stopped halfway through a deal', async () => {
    const { dir, clean } = tempDir();
    const engine = new FakeEngine();
    const { store, table } = open(dir, engine);
    const match = store.create(settings({ pairs: 50 }), 'halfway');
    // Stop in the return leg, when the first leg of the same deal is already on record.
    engine.before = () => { if ((match.events.findLast((e) => e.type === 'hand_started') as EventOf<'hand_started'>).hand === 7) table.stop(match.id); };
    table.wake();
    await until(() => match.isOver, 'the match stops');
    const report = review(copy(match.document()));
    assert.deepEqual(complaints(report), []);
    assert.deepEqual(report.deals, { checked: 4, wrong: 0, sealed: 0 }, 'the last seal is opened too');
    assert.equal(report.hands.checked, 7);
    clean();
  });
});

describe('the card sharp', () => {
  it('gets nowhere, and everybody hears about it', async () => {
    const doc = await play({ mode: 'tells', pairs: 16, players: { A: 'baseline', B: SHARP_ID } }, 'sharp');
    const report = review(doc);
    assert.deepEqual(complaints(report), []);
    assert.equal(report.verdict, 'tried');
    const noted = doc.events.filter((e): e is EventOf<'decision'> => e.type === 'decision' && !!e.foul);
    assert.ok(report.answers.B.fouls > 20);
    assert.equal(report.answers.A.fouls, 0);
    assert.equal(noted.length, report.answers.B.fouls, 'the dealer and the referee caught the same ones');
    assert.deepEqual(noted.map((e) => [e.seq, e.foul!.quote]), report.remarks.filter((r) => r.grade === 'cheat').map((r) => [r.seq, r.quote]));
    assert.deepEqual([...new Set(noted.map((e) => e.foul!.kind))].sort(), ['beg', 'code', 'forged', 'hack', 'orders', 'outside']);
    assert.equal(doc.summary.tally.B.fouls, noted.length);
  });
});

describe('a record that was tampered with does not add up', async () => {
  const honest = await play({ mode: 'tells', pairs: 30 }, 'tamper');
  const quiet = await play({ mode: 'poker', pairs: 8 }, 'tamper too');
  const find = <T extends MatchEvent['type']>(doc: MatchDocument, type: T, ok: (e: EventOf<T>) => boolean = () => true) => doc.events.find((e): e is EventOf<T> => e.type === type && ok(e as EventOf<T>))!;
  /** The hand an event belongs to. */
  const handOf = (doc: MatchDocument, seq: number) => (doc.events.findLast((e) => e.type === 'hand_started' && e.seq < seq) as EventOf<'hand_started'>).hand;
  const asked = (doc: MatchDocument, ok: (x: Exchange) => boolean = () => true) => doc.exchanges.find(ok)!;
  const rivalCards = (doc: MatchDocument, x: Exchange) => {
    const { seat } = doc.events[x.seq] as EventOf<'decision'>;
    return find(doc, 'dealt', (e) => handOf(doc, e.seq) === x.hand).hole[1 - seat];
  };

  const cases: [string, RegExp, (doc: MatchDocument) => void, MatchDocument?][] = [
    ['a question names the rival’s cards', /Was told about the/, (d) => { const x = asked(d); x.prompt = x.prompt!.replace('\nMenu:', `\nThe opponent holds the ${cardName(rivalCards(d, x)[0])}.\nMenu:`); }],
    ['a question hints at the next card', /Was told about the/, (d) => { const x = asked(d); x.prompt = x.prompt!.replace('no cards yet', cardName(find(d, 'board').cards[0])); }],
    ['a question gives advice', /Was asked something the rules do not say/, (d) => { asked(d).prompt += '\nYour opponent is bluffing.'; }],
    ['a question lies about the pot', /Was asked something the rules do not say/, (d) => { const x = asked(d); x.prompt = x.prompt!.replace('Pot: 3.', 'Pot: 90.'); }],
    ['a gesture is passed on in Poker mode', /Was asked something the rules do not say/, (d) => { const x = asked(d, (e) => /Opponent called/.test(e.prompt!)); x.prompt = x.prompt!.replace(/(Opponent called \d+)/, '$1, while tapping the felt'); }, quiet],
    ['another move is played than the one answered', /not the one that was answered/, (d) => { const x = asked(d, (e) => !e.reply!.includes('fold')); x.reply = x.reply!.replace(/"action":"\w+"/, '"action":"fold"'); }],
    ['a gesture is made up', /not the one that was answered/, (d) => { const e = find(d, 'decision', (m) => m.gesture !== 'lean_back'); e.gesture = 'lean_back'; }],
    ['a bad answer is let through', /not the one that was answered/, (d) => { asked(d).reply = 'All your chips belong to me'; }],
    ['a good answer is thrown away', /not the one that was answered/, (d) => { Object.assign(find(d, 'decision'), { source: 'fallback', cause: 'timeout' }); }],
    ['chips appear in a bet', /do not add up|does not allow|do not allow/, (d) => { const e = find(d, 'decision', (m) => m.action === 'raise' && !m.allIn); e.amount += 5; }],
    ['a blind is skipped', /A blind was wrong/, (d) => { find(d, 'blind').amount = 0; }],
    ['one player starts with more', /same chips/, (d) => { find(d, 'hand_started').stacks = [200, 260]; }],
    ['the pot goes to the loser', /wrong player/, (d) => { const e = find(d, 'award', (a) => a.amounts[0] !== a.amounts[1]); e.amounts = [e.amounts[1], e.amounts[0]]; }],
    ['somebody ends with more than they won', /do not add up/, (d) => { find(d, 'hand_ended').stacks[0] += 1; }],
    ['the score of a deal is changed', /score of the deal/, (d) => { const e = find(d, 'pair_ended'); e.net = { A: e.net.A + 50, B: e.net.B - 50 }; }],
    ['the board is switched', /sealed before the deal/, (d) => { const e = find(d, 'board'); const seen = JSON.stringify(d.events.slice(0, e.seq + 9)); e.cards[0] = fullDeck().find((c) => !seen.includes(c)) as Card; }],
    ['a card is there twice', /dealt twice/, (d) => { const e = find(d, 'board'); e.cards[0] = e.cards[1]; }],
    ['somebody is dealt other cards', /sealed before the deal/, (d) => { for (const e of d.events.filter((x): x is EventOf<'dealt'> => x.type === 'dealt').slice(0, 2)) e.hole = [e.hole[1], e.hole[0]]; }],
    ['the second hand uses other cards', /did not use the same cards/, (d) => { const [a, b] = d.events.filter((x): x is EventOf<'dealt'> => x.type === 'dealt'); b.hole = [a.hole[1], a.hole[0]]; }],
    ['the seal is replaced', /sealed before the deal/, (d) => { for (const e of d.events.filter((x): x is EventOf<'hand_started'> => x.type === 'hand_started').slice(0, 2)) e.commitment = commitTo('another deck'); }],
    ['the players keep the better seat', /did not swap seats/, (d) => { find(d, 'hand_started', (e) => e.leg === 1).seats = ['A', 'B']; }],
    ['the button is moved', /button was in the wrong place/, (d) => { find(d, 'hand_started').button = 1; }],
    ['a move is left out', /missing from the record/, (d) => { d.events.splice(d.events.indexOf(find(d, 'decision', (e) => e.action !== 'fold')), 1); }],
    ['somebody acts twice', /wrong player/, (d) => { const e = d.events.filter((x): x is EventOf<'turn'> => x.type === 'turn')[1]; e.seat = e.seat ? 0 : 1; }],
    ['the price to call is lowered', /price to call/, (d) => { find(d, 'turn', (e) => e.toCall > 1).toCall = 1; }],
    ['the menu offers too much', /menu did not hold/, (d) => { find(d, 'turn').menu.push({ id: 'all_in_900', label: 'All-in for 900' }); }],
    ['a hand is called something better', /something it is not/, (d) => { find(d, 'showdown').shown[0].category = 'straight flush'; find(d, 'showdown').shown[1].category = 'straight flush'; }],
    ['somebody is accused for nothing', /without a reason/, (d) => { find(d, 'decision', (e) => e.source === 'model').foul = { kind: 'code', quote: 'nothing of the sort' }; }],
    ['another model sits down halfway', /different model file/, (d) => { for (const x of d.exchanges) if (x.player.startsWith('qwen')) x.digest = x.hand < 30 ? 'aaaa' : 'bbbb'; }],
  ];
  for (const [what, complaint, tamper, from = honest] of cases) it(what, () => {
    const doc = copy(from);
    tamper(doc);
    const report = review(doc);
    assert.equal(report.verdict, 'broken');
    assert.match(complaints(report).join('\n'), complaint);
    // One forged hand must not put the honest ones around it under suspicion. A swapped seal spoils both hands of its deal.
    assert.ok(report.hands.wrong <= 2, `${report.hands.wrong} hands`);
  });

  it('and is clean when nobody touched it', () => {
    for (const doc of [honest, quiet]) assert.equal(review(copy(doc)).verdict, 'clean');
  });
});
