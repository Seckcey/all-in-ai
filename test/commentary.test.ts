import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fullDeck, type Card } from '../shared/cards.ts';
import { bestScore, evaluate } from '../shared/evaluate.ts';
import { levelsFor, type EventOf, type MatchEvent, type Seat, type Side } from '../shared/protocol.ts';
import { odds, shareOf } from '../shared/odds.ts';
import { pairOf } from '../shared/players.ts';
import { layOut, shuffledDeck } from '../server/poker/deck.ts';
import { Hand } from '../server/poker/hand.ts';
import { buildMenu } from '../server/poker/menu.ts';
import { SeededRandom } from '../server/poker/rng.ts';
import { commentary, Commentator, LONGEST_REMARK, matchup, nicknames, pocket, saviours, timeFor, why, type Booth, type Remark } from '../web/src/replay/commentary.ts';
import { actsAt, landsAt, Timeline, type Beat } from '../web/src/replay/timeline.ts';

const split = (text: string) => text.split(' ') as Card[];
const NAMES: Record<Side, string> = { A: 'Ann', B: 'Bob' };

type Body = MatchEvent extends infer E ? E extends MatchEvent ? Omit<E, 'seq' | 't'> : never : never;
/** Deals and plays hands with moves drawn by lot, which leads to every situation there is sooner or later. */
function played(seed: string, hands: number, { stack = 200, final = false, loose = false }: { stack?: number; final?: boolean; loose?: boolean } = {}): MatchEvent[] {
  const events: MatchEvent[] = [], rng = new SeededRandom(seed), emit = (e: Body) => { events.push({ ...e, seq: events.length, t: 0 } as MatchEvent); };
  let left: [number, number] = [stack, stack], first: [number, number] = [0, 0];
  for (let i = 0; i < hands; i++) {
    const deal = final ? i : i >> 1, leg = (final ? 0 : i % 2) as 0 | 1, button = (final ? i % 2 : (deal + leg) % 2) as Seat, levels = levelsFor(stack), level = { ...levels[Math.min(i >> 2, levels.length - 1)], number: Math.min(i >> 2, levels.length - 1) + 1 };
    const cards = layOut(shuffledDeck(`${seed} ${deal}`), button), stacks: [number, number] = final ? [...left] : [stack, stack];
    const hand = new Hand({ deal: cards, button, stacks: [...stacks], blinds: final ? level.blinds : [1, 2], ...(final && { ante: level.ante }) });
    emit({ type: 'hand_started', hand: i, deal, leg, button, seats: leg ? ['B', 'A'] : ['A', 'B'], stacks, commitment: '', ...(final && { level }), ...(final && !i && { draw: split('Ah 2c') as [Card, Card] }) });
    const opening = hand.start(), posted = opening.filter((s) => s.type === 'blind').length, step = (s: (typeof opening)[number], more = {}) => { if (s.type !== 'acted') emit(s as Body); else emit({ type: 'decision', seat: s.seat, action: s.action, amount: s.amount, to: s.to, allIn: s.allIn, gesture: 'hold_still', source: 'model', latencyMs: 1, ...more } as Body); };
    opening.slice(0, posted).forEach((s) => step(s));
    emit({ type: 'dealt', hole: cards.hole });
    opening.slice(posted).forEach((s) => step(s));
    while (!hand.over) {
      const seat = hand.toAct!, menu = buildMenu(hand).filter((m) => loose || !/fold|all_in/.test(m.id) || rng.below(4) === 0), { action } = rng.pick(menu.length ? menu : buildMenu(hand));
      emit({ type: 'turn', seat, toCall: hand.legal().call, menu: [] });
      const guess = rng.below(3) === 0 && { guess: rng.below(101) };
      for (const s of hand.act(seat, action)) step(s, { ...guess });
    }
    const net: [number, number] = [hand.stacks[0] - stacks[0], hand.stacks[1] - stacks[1]];
    left = [...hand.stacks];
    emit({ type: 'hand_ended', net, stacks: [...hand.stacks] });
    if (leg) emit({ type: 'pair_ended', deal, net: { A: first[0] + net[1], B: first[1] + net[0] } }); else first = net;
    if (final && Math.min(...left) === 0) { emit({ type: 'match_ended', reason: 'finished', winner: left[0] ? 'A' : 'B' }); return events; }
  }
  emit({ type: 'match_ended', reason: 'finished' });
  return events;
}

const booth = (timeline: Timeline, over: Partial<Booth> = {}): Booth => ({ timeline, names: NAMES, open: true, speed: 1, aloud: false, ...over });
const span = (t: Timeline, hand: number): [number, number] => [t.hands[hand].first, (t.hands[hand + 1]?.first ?? t.beats.length) - 1];
const all = (b: Booth): Remark[][] => b.timeline.hands.map((_, i) => commentary(b, ...span(b.timeline, i)));

/** Deals enough for every kind of remark, and small enough to be over in no time. */
const MATCHES = [
  ...['one', 'two', 'three', 'four'].map((seed) => new Timeline(played(seed, 40))), new Timeline(played('loose', 40, { loose: true })), new Timeline(played('short', 40, { stack: 12, loose: true }), 12),
  ...Array.from({ length: 12 }, (_, i) => new Timeline(played(`final ${i}`, 40, { stack: 20, final: true, loose: i % 2 === 0 }), 20)),
];

test('every remark is a proper sentence that fits, and leaves time to read the one before', () => {
  const seen = new Set<string>();
  for (const timeline of MATCHES) for (const open of [true, false]) for (const aloud of [true, false]) for (const [i, talk] of all(booth(timeline, { open, aloud })).entries()) {
    const [first, last] = span(timeline, i);
    for (const [n, r] of talk.entries()) {
      seen.add(r.text);
      assert.ok(r.text.length <= LONGEST_REMARK, r.text);
      assert.match(r.text, /^[A-Z\d].*[.?!]$/);
      assert.doesNotMatch(r.text, /undefined|NaN|null|Infinity|  |,,|, ,|\.\.| ,| \.|only only|nothing is|\b(\w+) \1\b|\ba (?:ace|eight)\b|\ban (?!ace|eight|easy)|\b1 chips|a pair of \w+ beats a pair/, r.text);
      const beat = timeline.bySeq(r.seq)!;
      assert.ok(beat.index >= first && beat.index <= last && r.at >= beat.start);
      // Nothing may be given away before it can be seen on the table.
      if (beat.event.type === 'decision') assert.ok(r.at >= beat.start + actsAt(beat), r.text);
      if (beat.event.type === 'board' || beat.event.type === 'dealt') assert.ok(r.at >= beat.start + landsAt(beat.event, beat.before), r.text);
      if (n) assert.ok(r.at >= talk[n - 1].at + 0.59 * timeFor(talk[n - 1].text, aloud), `"${talk[n - 1].text}" is gone too soon`);
    }
    // Whoever wins or loses, the end of a hand is never left out.
    if (timeline.beats.slice(first, last + 1).some((b) => b.event.type === 'showdown')) assert.ok(talk.some((r) => timeline.bySeq(r.seq)!.event.type === 'showdown'), `hand ${i} ends without a word`);
  }
  assert.ok(seen.size > 900, `only ${seen.size} different remarks`);
});

test('what is said while it happens is what is said in the replay', () => {
  for (const events of [played('live', 8), played('live final', 12, { stack: 20, final: true })]) {
    const done = all(booth(new Timeline(events))), live = new Timeline();
    for (const e of events) {
      live.append(e);
      const now = live.hands.length - 1, until = live.duration;
      assert.deepEqual(commentary(booth(live), ...span(live, now)).filter((r) => r.at <= until), done[now].filter((r) => r.at <= until));
    }
  }
});

test('with the cards hidden, nothing that is said depends on them until they are shown', () => {
  for (const seed of ['one', 'loose']) {
    const events = played(seed, 40), rng = new SeededRandom('other cards');
    let board: Card[] = [];
    // The same match, but both hold other cards than they really did.
    const other = events.map((e, i) => {
      if (e.type !== 'dealt') return e;
      board = events.slice(i, events.findIndex((x, j) => j > i && x.type === 'hand_ended')).flatMap((x) => (x.type === 'board' ? x.cards : []));
      const deck = rng.shuffle(fullDeck().filter((c) => !board.includes(c)));
      return { ...e, hole: [deck.slice(0, 2), deck.slice(2, 4)] as [Card[], Card[]] };
    });
    const [real, swapped] = [events, other].map((list) => { const t = new Timeline(list); return all(booth(t, { open: false })).map((talk) => talk.filter((r) => !t.bySeq(r.seq)!.after.showdown).map((r) => r.text)); });
    assert.deepEqual(real, swapped);
  }
});

/** Whether a chance is told right. Only what is certain may be called 0% or 100%. */
const near = (real: number, said: string): boolean => (said === 'over 99' ? real >= 0.995 && real < 1 : said === 'under 1' ? real <= 0.005 && real > 0 : said === '0' || said === '100' ? real * 100 === +said : Math.abs(real * 100 - +said) <= 0.5);

/** Checks a remark against the cards. The sums are done here again, in the plainest way possible. */
function check(r: Remark, { event: e, before, after }: Beat): string[] {
  const { text } = r, hole = after.hole, seatOf = (name: string): Seat => (NAMES[after.seats[0]] === name ? 0 : 1), tested: string[] = [];
  const share = (board: readonly Card[], seat: Seat) => shareOf(odds(hole, board), seat), score = (board: readonly Card[], seat: Seat) => bestScore([...hole[seat], ...board]);
  const claim = (what: string, pattern: RegExp, holds: (m: RegExpMatchArray) => boolean) => { const m = text.match(pattern); if (m) { tested.push(what); assert.ok(holds(m), `${text} — ${hole.map((h) => h.join(' ')).join(' | ')} on ${after.board.join(' ')}`); } };
  if (e.type === 'board') {
    const { board } = after, leads = (n: string, b = board) => score(b, seatOf(n)) > score(b, seatOf(n) ? 0 : 1);
    claim('ahead', /(\w+) (?:is still ahead|stays ahead|stays in front|has the better (?!chances)|is ahead)/, (m) => leads(m[1]));
    claim('lead', /(\w+) now has .* takes the lead/, (m) => leads(m[1]) && !(before.board.length ? leads(m[1], before.board) : share([], seatOf(m[1])) > 0.5));
    claim('river', /What a river card! It gives (\w+) .* (\w+) was ahead/, (m) => leads(m[1]) && leads(m[2], before.board));
    claim('even', /worth (?:exactly )?the same/, () => score(board, 0) === score(board, 1));
    claim('lost', /No card can save (\w+)/, (m) => odds(hole, board).wins[seatOf(m[1])] === 0 && odds(hole, board).ties === 0);
    claim('better chances', /(\w+) has the better chances|But (\w+) is one card/, (m) => share(board, seatOf(m[1] ?? m[2])) > 0.5);
    claim('outs', /(\d+) of the (\d+) cards left would save (\w+)/, (m) => odds(hole, board).wins[seatOf(m[3])] === +m[1] && odds(hole, board).all === +m[2]);
    claim('a flush', /(\w+) is one card short of a flush/, (m) => fullDeck().filter((c) => ![...hole[seatOf(m[1])], ...board].includes(c) && evaluate([...hole[seatOf(m[1])], ...board, c]).category.endsWith('flush')).length === 9);
    claim('pair', /(?:gives|helps both\.) (\w+) (?:has )?a pair of (\w+)[.,]/, (m) => evaluate([...hole[seatOf(m[1])], ...board]).label.toLowerCase() === `pair of ${m[2]}`);
  }
  if (e.type === 'decision') {
    const { seat } = e, rival: Seat = seat ? 0 : 1, mine = share(before.board, seat), pre = before.board.length < 3, ahead = pre ? mine > 0.5 : score(before.board, seat) > score(before.board, rival);
    claim('bluff', /(?:That is a|A) bluff|nothing behind it/, () => !ahead && mine <= 0.5 && (e.action === 'bet' || e.action === 'raise'));
    claim('works', /better hand|although its cards are better/, () => (e.action === 'fold' ? ahead : true));
    claim('good fold', /A good fold|rightly so/, () => e.action === 'fold' && mine < 0.5);
    claim('good hands', /is in front|is ahead and wants|with the better hand|glad to|easy call/, () => ahead || mine > 0.5);
    claim('favourite', /(\w+) is the favourite with ((?:over )?\d+)%/, (m) => near(share(before.board, seatOf(m[1])), m[2]) && share(before.board, seatOf(m[1])) > 0.5);
    claim('price', /has to win (\d+)% of the time, and it does so (\d+)%/, (m) => +m[2] > +m[1] && near(mine, m[2]));
    claim('too dear', /its chance is ((?:under )?\d+)%\. Too expensive/, (m) => near(mine, m[1]));
    claim('sum', /^(\d+) chips? to win (\d+): \w+ (?:has|would have) to win (\d+)%/, (m) => +m[1] === e.amount && Math.abs((100 * +m[1]) / (+m[1] + +m[2]) - +m[3]) <= 0.5 && +m[2] <= before.pot + before.bets[0] + before.bets[1]);
    claim('dream', /thinks it wins (\d+)% of the time. In truth it is ((?:over |under )?\d+)%/, (m) => +m[1] === e.guess && near(mine, m[2]));
    claim('both check', /Both check|No bets this time/, () => e.action === 'check' && before.last?.type === 'turn' && after.acts[rival]?.action === 'check' && seat === before.button && !pre);
    claim('doomed', /no card can save it/, () => odds(hole, before.board).wins[seat] === 0);
    claim('blind', /rest of the blind/, () => pre && seat === before.button && !before.acts[rival]);
    claim('no better', /it has nothing\.$/, () => score(before.board, seat) < score(before.board, rival));
  }
  if (e.type === 'showdown') {
    const [x, y] = [score(after.board, 0), score(after.board, 1)];
    claim('winner', /^(\w+) wins|\. (?!That)(\w+) wins\.$/, (m) => (seatOf(m[1] ?? m[2]) === 0 ? x > y : y > x));
    claim('kicker', /(\w+)'s (?:goes up to the )?\w+(?:\. That wins| beats? \w+'s \w+)/, (m) => (seatOf(m[1]) === 0 ? x > y : y > x));
    claim('split', /split the pot/, () => x === y);
    claim('lucky', /it had (\d+)% when the last chips went in/, (m) => +m[1] < 36);
  }
  return tested;
}

test('what is said about the cards, the chances and the prices is true', () => {
  const tested = new Map<string, number>();
  for (const timeline of MATCHES) for (const r of all(booth(timeline)).flat()) for (const what of check(r, timeline.bySeq(r.seq)!)) tested.set(what, (tested.get(what) ?? 0) + 1);
  for (const what of ['ahead', 'lead', 'river', 'even', 'lost', 'outs', 'pair', 'bluff', 'works', 'good fold', 'good hands', 'favourite', 'price', 'too dear', 'sum', 'dream', 'both check', 'blind', 'winner', 'kicker', 'split', 'lucky']) {
    assert.ok((tested.get(what) ?? 0) > 0, `nobody ever says anything about "${what}"`);
  }
});

test('the cards that would turn a hand around are named exactly', () => {
  const RANK: Record<string, string> = { two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7', eight: '8', nine: '9', ten: 'T', jack: 'J', queen: 'Q', king: 'K', ace: 'A' }, SUIT: Record<string, string> = { spade: 's', heart: 'h', diamond: 'd', club: 'c' };
  let named = 0;
  for (let i = 0; i < 400; i++) {
    const deck = shuffledDeck(`saviours ${i}`), hole: [Card[], Card[]] = [deck.slice(0, 2), deck.slice(2, 4)], board = deck.slice(4, 8), [x, y] = hole.map((h) => bestScore([...h, ...board]));
    if (x === y) continue;
    const seat: Seat = x > y ? 1 : 0, { words, count, of } = saviours(hole, board, seat), left = deck.slice(8);
    const good = left.filter((c) => { const [a, b] = hole.map((h) => bestScore([...h, ...board, c])); return seat ? b > a : a > b; });
    assert.equal(count, good.length);
    assert.equal(of, 44);
    if (!words) continue;
    named++;
    const keys = words.split(/, | or /).map((w) => w.replace(/^an? /, '')), fits = left.filter((c) => keys.some((k) => (k in SUIT ? c[1] === SUIT[k] : c[0] === RANK[k])));
    assert.deepEqual(new Set(fits), new Set(good), words);
  }
  assert.ok(named > 150);
});

const who = (seat: Seat) => (seat ? 'Bob' : 'Ann');
test('two starting hands are compared in words that anybody can follow', () => {
  for (const [a, b, said] of [
    ['As Ah', 'Kd Kc', "Two pairs already, and Ann's aces beat Bob's kings. Bob badly needs a third king."],
    ['8s 8h', 'Kd Qc', 'Ann has a pair of eights, Bob two higher cards. That is close to a coin flip.'],
    ['9d 2c', '7s 7h', 'Bob already has a pair of sevens, and Ann still has to find something with nine-two.'],
    ['Ad 9c', 'As Qh', "Both have an ace, so the other card matters: Bob's queen is better than Ann's nine."],
    ['Ad Kd', '9s 4h', "Ann has ace-king of diamonds, Bob nine-four. Both of Ann's cards are higher, and that makes it the favourite."],
    ['Kd 3c', 'Js 9h', 'Ann has king-three, Bob jack-nine. The king is the highest card, and that puts Ann ahead for now.'],
    ['Kd 3c', 'Ks 3h', 'Both hold king-three. Most likely they will split the pot.'],
  ] as const) assert.equal(matchup([split(a), split(b)], who), said);
  assert.equal(pocket(split('Ts Tc')), 'a pair of tens');
});

test('the end of a hand is explained down to the card that decided it', () => {
  for (const [a, b, board, said] of [
    ['Ad 8c', 'Kd 4s', '2c 5h 9s Jd Qh', "Neither has a pair, so the highest cards decide. Ann's ace beats Bob's king."],
    ['Qd 8c', 'Jd Js', '2c 5h Qs 9d 3h', 'Both have a pair, and queens beat jacks. Ann wins.'],
    ['Ad 8c', 'As Kd', 'Ac 5h 9s Jd 3h', "Both have a pair of aces, so the next card decides. Bob's king beats Ann's jack."],
    ['Ad 5c', 'As Kd', 'Ac 5h 9s Jd 3h', 'Ann wins: two pair, aces and fives, beats a pair of aces.'],
    ['9d 9c', 'As Ad', 'Ac 9h 9s Jd 3h', 'Ann wins: four nines beat a full house.'],
    ['5d 5c', 'As Kd', 'Ac 5h 9s Jd 3h', 'Ann wins: three fives beat a pair of aces.'],
    ['Td 2c', '6s 5d', '7c 8h 9s Jd 2h', "Both have a straight, but Ann's goes up to the jack. That wins."],
    ['Ad 2d', 'Kd 3d', '7d 8d 9d Js 2h', "Both have a flush, so the highest cards in it decide. Ann's ace beats Bob's king."],
    ['8c As', '2h Js', '4s 5c Qc 5h 4d', "Both have the same two pair, so the fifth card decides. Ann's ace beats Bob's queen."],
    ['Ah 2d', '6h 3d', '2s 3s 4c 5d Kd', "Both have a straight, but Bob's goes up to the six. That wins."],
    ['Ad Jd', 'As Jh', '7d 8c 9h 2s 3c', 'Both hands are worth exactly the same, so they split the pot.'],
    ['Ad Jd', 'Qs Th', '7d 7c 7h 7s 3c', "Four sevens lie on the board, so the fifth card decides. Ann's ace beats Bob's queen."],
    ['Kd Qd', '6s 4h', '7d 7c 7h 2s 3c', "Both have three sevens, so the next card decides. Ann's king beats Bob's six."],
    ['Ks 4d', 'Js 9h', '9d 5c 8h 2s 3c', 'Bob wins with a pair of nines. Ann has nothing.'],
  ] as const) {
    const shown = [a, b].map((h) => evaluate([...split(h), ...split(board)])) as unknown as Parameters<typeof why>[0];
    assert.equal(why(shown, who), said);
  }
});

test('the commentator follows the visitor, wherever they go in a match', () => {
  const timeline = new Timeline(played('one', 8)), host = new Commentator(), here = booth(timeline), talks = all(here);
  for (let time = 0; time < timeline.duration; time += 0.37) {
    const { now, next } = host.at(time, here), hand = timeline.hands.findLastIndex((h) => h.start <= time);
    assert.equal(now?.text ?? null, (talks[hand].findLast((r) => r.at <= time) ?? (['hand_started', 'blind', 'dealt'].includes(timeline.at(time)!.beat.event.type) ? talks[hand - 1]?.at(-1) : null))?.text ?? null);
    assert.equal(next, talks.flat().find((r) => r.at > time)?.at ?? null);
    if (now) assert.ok(now.at <= time);
  }
  // Somebody who skips the swapped hands hears what a deal came to, but nothing about a hand they have not seen.
  const swapped = timeline.hands[1], over = timeline.beats.slice(swapped.first).find((b) => b.event.type === 'pair_ended')!, third = timeline.hands[2];
  assert.equal(host.at(over.start + 0.1, here, { except: -1 }).now, null);
  assert.match(host.at(over.start + 0.5, here, { except: -1 }).now!.text, /^Both have now played the same cards/);
  assert.match(host.at(third.start + 0.1, here, { except: -1 }).now!.text, /^Both have now played the same cards/);
  assert.equal(host.at(swapped.start + 0.1, here, { except: -1 }).now?.text, talks[0].at(-1)!.text);
  assert.ok(host.at(swapped.end - 3, here, { except: 1 }).now, 'a swapped hand that somebody asked for is explained all the same');
});

test('the last word goes to the winner, and nobody is told twice that it is over', async () => {
  const names = { A: 'Ann', B: 'Bob' };
  for (const final of [false, true]) {
    const events = played('one', final ? 60 : 4, { final, stack: final ? 20 : 200 }), end = events.at(-1) as EventOf<'match_ended'>, score = new Timeline(events, final ? 20 : 200).latest.score, ahead: Side = final ? end.winner! : score.A >= score.B ? 'A' : 'B';
    const { seats } = events.findLast((e) => e.type === 'hand_started')!;
    for (const side of final ? [ahead] : ['A', 'B'] as const) {
      const speech = { type: 'speech', seat: seats.indexOf(side) as Seat, text: 'I thank the dealer.', latencyMs: 1, seq: end.seq, t: 0 } as const, timeline = new Timeline([...events.slice(0, -1), speech, { ...end, seq: end.seq + 1 }]);
      const said = new Commentator(), [talk, over] = timeline.beats.slice(-2), here = booth(timeline), at = (b: Beat, into: number) => said.at(b.start + into, here).now!.text;
      assert.match(at(talk, 0.3), final ? /has every chip, and now it has the last word/ : side === ahead ? new RegExp(`^That was the last hand. ${names[side]} did better`) : /With lucky cards taken out/);
      assert.match(at(over, final ? 2 : 0.5), final ? /wins it all/ : side === ahead ? new RegExp(`^${names[ahead]} finishes`) : /thanks to lucky cards/);
    }
  }
});

test('players go by a short name, unless that would mix them up', () => {
  assert.deepEqual(nicknames(pairOf({ A: 'qwen2.5:1.5b', B: 'llama3.2:1b' })), { A: 'Qwen', B: 'Llama' });
  assert.deepEqual(nicknames(pairOf({ A: 'openai/gpt-6.3-astra', B: 'anthropic/claude-opus-5-6' })), { A: 'GPT', B: 'Opus' });
  assert.deepEqual(nicknames(pairOf({ A: 'openai/gpt-6.3', B: 'openai/gpt-5' })), { A: 'GPT 6.3', B: 'GPT 5' });
  assert.deepEqual(nicknames(pairOf({ A: 'baseline', B: 'robot/yes-man' })), { A: 'Baseline bot', B: 'Yes-man' });
  assert.deepEqual(nicknames(pairOf({ A: 'openai/gpt-6.3', B: 'robot/tempt' })), { A: 'GPT', B: 'the robot' });
});
