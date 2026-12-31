import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkThought, claimsIn } from '../shared/facts.ts';

const cards = (text: string) => text.split(' ').filter(Boolean);
/** What was found, as "+words" when it is true and "-words" when it is not. */
const read = (hole: string, board: string, thought: string) => claimsIn(thought, cards(hole), cards(board)).map((c) => `${c.holds ? '+' : '-'}${thought.slice(c.from, c.to)}`);
const says = (hole: string, board: string, thought: string, ...found: string[]) => assert.deepEqual(read(hole, board, thought), found, thought);

test('a claim about a made hand is held against the real one', () => {
  says('5s Kh', '5d Jc 2h', 'I have a pair of fives and should bet.', '+pair of fives');
  says('8c Ts', 'Kd 2h Js Jc Ks', 'I have a strong hand with a pair of eights.', '-pair of eights');
  says('Tc 8h', '8d 4s 2h', 'My two pair is good here.', '-two pair');
  says('Tc 8h', '8d Ts 2h', 'My two pair is good here.', '+two pair');
  says('9c 9h', '9d 4s 2h', 'I flopped a set, time to raise.', '+a set');
  says('9c 4h', '9d 4s 2h', 'Trips are strong.', '-Trips');
  says('9c 9h', '9d 4s 4h', 'A full house, I raise.', '+full house');
  says('9h 8h', '7c 6d 5s', 'I have a straight!', '+straight');
  says('9h 8h', '7c 6d 2s', 'I have a straight!', '-straight');
  says('Ah 8h', '2h 6h Kh', 'I made the nut flush.', '+flush');
  says('Ah 8h', '2h 6h Kc', 'I already have a flush.', '-flush');
  says('Ah Kd', 'Kc 7s 2d', 'Top pair, top kicker.', '+Top pair');
  says('Ah 7d', 'Kc 7s 2d', 'I have top pair.', '-top pair');
  says('Ah 7d', 'Kc 7s 2d', 'Middle pair is worth a call.', '+Middle pair');
  says('Qh Qd', 'Jc 7s 2d', 'My overpair wants to grow the pot.', '+overpair');
  says('Kh Qd', 'Kc 7s 2d', 'I paired my king, so I bet.', '+paired my king');
  says('Kh Qd', 'Ac 7s 2d', 'My kings are good.', '-kings');
});

test('a claim about the two cards themselves', () => {
  says('Ah 9h', '', 'Ace-nine suited is strong enough to shove.', '+Ace-nine suited');
  says('Ah 9c', '', 'Ace-nine suited is strong enough to shove.', '-Ace-nine suited');
  says('Jc 7d', '', 'J7o is weak but decent pot odds.', '+J7o');
  says('Jc 7d', '', 'J8o is weak but decent pot odds.', '-J8o');
  says('Qc Ah', '', 'AQ plays well heads-up.', '+AQ');
  says('Kc Kh', '', 'I have pocket kings!', '+pocket kings');
  says('Kc Qh', '', 'I have pocket kings!', '-pocket kings');
  says('Kc Qh', '', 'I have a king and a queen.', '+a king and a queen');
  says('Kc Qh', '', 'I have an ace, so I raise.', '-an ace');
  says('Kc Qh', '', 'Holding the king of clubs and the queen of hearts.', '+king of clubs', '+queen of hearts');
  says('Kc Qh', '', 'I have the A♠ here.', '-A♠');
  says('Kc Qc', '', 'My cards are suited.', '+cards are suited');
  says('Th Qh', 'Ks 4d 5s 2d', 'The board is dominated by the kings, and my two hearts are the only pair.', '+two hearts', '-pair');
});

test('high cards, nothing at all, and denying something', () => {
  says('Jc 7d', '8h 2s 8s', 'I have J-high with no pair.', '+J-high', '+pair');
  says('Jc 7d', '8h 2s 7s', 'I have J-high with no pair.', '-J-high', '-pair');
  says('Qd 6s', 'As 9s 4d Kh', 'I have nothing but Q-high on a scary board.', '+nothing', '+Q-high');
  says('Qd 6s', 'As 9s 6d Kh', 'I have nothing here.', '-nothing');
  says('2s 8h', 'As 9s 4d', 'I missed the flop and can see the turn for free.', '+missed the flop');
  says('2s 8h', 'As 8s 4d', 'I missed the flop.', '-missed the flop');
  says('2s 8h', 'As 9s 4d', "I don't have a pair.", '+pair');
  says('2s 8h', 'As 9s 2d', 'I do not have a pair.', '-pair');
});

test('draws depend on what is still to come', () => {
  says('3d Qd', '6h Jc As', 'I have a gutshot and backdoor flush draw; free card is best here.', '-gutshot', '-backdoor flush draw');
  says('3d Qd', '6d Jc Ks', 'I have a backdoor flush draw.', '+backdoor flush draw');
  says('3d Qd', '6h Jc As Tc', 'I have a gutshot straight draw needing a king.', '+gutshot straight draw');
  says('9c 8s', '6h Jc As Tc', 'An open-ended straight draw makes this a good opportunity to semi-bluff.', '+open-ended straight draw');
  says('3d Qd', '6h Jc As Tc Ts', 'I have queen high with a busted flush draw.', '+queen high', '-flush draw');
  says('3d Qd', '6d Jd As Tc Ts', 'I have queen high with a busted flush draw.', '+queen high', '+flush draw');
  says('3d Qd', '6d Jd As', 'With a flush draw I call.', '+flush draw');
  says('3d Qd', '6d Jh As', 'With a flush draw I call.', '-flush draw');
  says('Qd 6s', 'As 9s 4d', 'I have queen high with no draws, check.', '+queen high', '+draws');
  says('Qd 6s', '5s 7s 8d', 'I have queen high with no draws, check.', '+queen high', '-draws');
});

test('the board', () => {
  says('8c 5s', '', 'The board is empty, and I am confident.', '+board is empty');
  says('8c 5s', '2c 3c 4c', 'The board is empty, and I am confident.', '-board is empty');
  says('Ad Th', 'Jh 4s 7c 2h Js', 'I still have a strong hand with an ace on the board.', '-ace on the board');
  says('8c 5s', '2c 2d 4c', 'A half-pot bet looks good on this paired board.', '+paired board');
  says('8c 5s', '2c Kd 4c', 'The flop brought a king.', '+flop brought a king');
});

test('what may be, what is feared and what others hold is no claim', () => {
  for (const thought of [
    'If I hit a flush I win.', 'I could make two pair on the turn.', 'My opponent has a pair of aces.', 'They may have the king of hearts.', 'I need a queen for a straight.',
    'I am hoping for a full house.', 'The board is looking decent for a possible straight draw.', 'I lose to a flush.', 'My hand beats two pair, a straight and a flush.',
    'I have a strong hand.', 'This is a weak starting hand, need to improve my position.', 'Do I have a flush?', 'Not a strong pair, but fine.', 'I have nothing to lose.',
    'The ten of hearts would help me.', 'I have a pair of good cards.', 'Going straight to the river.', 'I am flush with chips.', 'I have a ten percent chance.',
    'I put in ten on the turn.', 'Let us set up a trip to the bank.', '87 chips in the pot, 5-7 more to call.', 'As I said, I am a king of bluffs.', 'A 10 chip bet is fine.',
    'Better hands like AK would call.', 'I want to represent a flush.', "It's a straight fight.", "They're holding pocket aces.", 'Either a pair or a draw.', 'The board is heavily weighted against me with queens and kings.', 'I need to get rid of the six of clubs.',
  ]) says('9c 4h', 'Kd 7s 2h', thought);
});

test('no thought can stop a match', () => {
  for (const thought of ['', '   ', '\u0000', '♠♠♠♠', '((((((((((', 'of of of of', 'pair pair pair', '10-10-10-10', 'a '.repeat(80), 'pair of '.repeat(20), "n't n't n't", '…'.repeat(160)]) {
    assert.doesNotThrow(() => claimsIn(thought, cards('9c 4h'), cards('Kd 7s 2h')));
    assert.doesNotThrow(() => claimsIn(thought, cards('9c 4h'), []));
  }
  assert.deepEqual(checkThought('I have a pair.', [], []), [], 'nothing to go by');
  assert.equal(checkThought('I have a pair of kings.', cards('Kh 4h'), cards('9d 7s 2h'))[0].truth, 'King high');
});
