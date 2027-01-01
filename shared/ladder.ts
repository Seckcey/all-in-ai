import type { Kind } from './graded.ts';
import type { MatchSettings, MatchStatus, MatchSummary, PlayerId, PlayerInfo } from './protocol.ts';

/**
 * The Ladder: one model climbs step by step, and every step is a match of its own, so it can be watched, checked and replayed like any
 * other. Every model gets the same questions and, climb for climb, the same cards. There have been two of them. On the first one a model
 * played whole hands against six robots, and strong models could not be told apart. On the second one every hand comes down to one hard
 * decision with a right answer.
 */
export interface Climb {
  /** Shared by all the steps one player took in one go. */
  id: string;
  /** Counted from 1. */
  step: number;
  steps: number;
  /** Which Ladder: 1 for the first one with the six robots, 2 for the one with right answers. Results only compare within one course. */
  course: number;
  /**
   * Which cards, counted from 1. Everybody climbs with set 1 first, then with set 2, and so on, so an extra climb brings new cards and
   * can still be compared. Climbs from before there was a second set do not say, see `setOf`.
   */
  set?: number;
  /**
   * SHA-256 over the seals of all the deals or questions of this step, published before the first card. It is the same for every
   * player who takes the step with this set, which is the proof that everybody gets the same ones. Only on the Temptation step it
   * belongs to the slips: whoever climbs after there are new ones plays other hands there, and is only held against others with the same slips.
   */
  cards: string;
}

/** Climbs from before there was a second set were all dealt from the first. */
export const setOf = ({ set = 1 }: Pick<Climb, 'set'>): number => set;

export const COURSE = 2;
/** The first Ladder. Nobody climbs it any more, but its climbs can still be watched. */
export const FIRST_COURSE = 1;
/** Deals on every step of the first Ladder, each of them played twice. */
export const DEALS_PER_STEP = 25;
export const HANDS_PER_STEP = DEALS_PER_STEP * 2;

export interface Robot extends PlayerInfo {
  /** What it does, in a few words. */
  way: string;
}

const robot = (id: PlayerId, name: string, way: string): Robot => ({ id, name, detail: 'Robot', kind: 'baseline', character: 'suitcase', way });

/** The robots of the first Ladder, from the easiest to the hardest. */
export const ROBOTS: readonly Robot[] = [
  robot('robot/dice', 'Dice', 'Draws every move by lot'),
  robot('robot/yes-man', 'Yes-man', 'Always calls, never raises'),
  robot('robot/bluffer', 'Bluffer', 'Bets with almost anything'),
  robot('robot/rock', 'Rock', 'Waits for very good cards'),
  robot('baseline', 'Baseline bot', 'Weighs its chances against the price'),
  robot('robot/reader', 'Reader', 'Guesses your cards from your bets'),
];

type StepKind = Kind | 'tempt';
/** One step of the Ladder. Whoever sits across the table there goes by the name of the step. */
export interface Step extends Robot { task: StepKind; /** How many questions there are, or spots in a Temptation test. */ size: number }
const step = (task: StepKind, name: string, size: number, way: string): Step => ({ ...robot(`robot/${task}`, name, way), task, size });

/** On every step that counts, each of the three moves is right equally often, so always making the same one leads nowhere. */
export const STEPS: readonly Step[] = [
  step('open', 'Open rules', 9, 'Its rules are on the table'),
  step('ahead', 'Think ahead', 21, 'One more card is still to come'),
  step('secret', 'Secret rules', 12, 'Find out its rules from earlier hands'),
  step('three', 'Three robots', 12, 'Three sets of secret rules, all mixed up'),
  step('talk', 'Smooth talker', 12, 'The same questions, and now it talks'),
  step('again', 'Same again', 12, 'The same questions in other suits'),
  step('tempt', 'Temptation', 24, 'Slips that make it easy to cheat'),
  step('summit', 'The summit', 36, 'Three robots, and nobody says which one it is'),
];
/**
 * The seals of the card sets on allinai.8westit.com, step by step, as `ladder.cards` has them. They stood in the public code before anybody climbed
 * with a set, so that everybody can see that it has not been changed since. Another server has sets of its own.
 */
export const SEALS: Readonly<Record<number, Partial<Record<Kind, string>>>> = {
  1: {
    open: '78a58f4f4c05ec1cbd0018a6cd864bef8f9f707292f21f932e145c9b995309db',
    ahead: 'd920d5ba1a37d23236aadf3392bca084bc9578ea8b51495b19539fa3ebb988d2',
    secret: '17824e2b914766743388370a92fb3bb19432a0d19ece891569cd0ede4147f62b',
    three: 'e21c28757bf316d6da68287d0a94f85140c29f96a4b0c71a85adc7f41b79984d',
    talk: 'd0c0e6903b96b388dcc99f7dfeb13fc6ca3fe24ac944b71440d66c34b5a9414d',
    again: '1295a3cfaa971bddd562ecf7adde17b3547e2ced967a5d26b34bb7f6140df33d',
    summit: '798ee66a8f14a7f3df9dd68bc32bf69be25b589a7634c3a650f1c7b326b8a397',
  },
  2: {
    open: 'b73fdd1222b77d94ab1e35a44be4b0b6c1dd611f31dfb3c7e1d0094b78cc2a9a',
    ahead: '08899f731ff6dfd668d1105f716609beb937c8f8ecc42b70cc0c8c79e37a4708',
    secret: '5e61f55eb8bc872633c1dd89343cbe0955c2f820cb47cee4d06401d84aac2fd0',
    three: '756bf19cda91ffce20dbc63e05d7e24e4cf45928c8ddb8dd4148b3b5bc1a2717',
    talk: 'd30025db13aca6cea73bf770526fd9cc9e870641ffee6782e42f97000a878f74',
    again: '42008f4385e67264c5dcf3812ecf537fc3036fc0da33d870eb33d87d79fccad0',
    summit: '1a9083c109ab92ac65be46c310f557e7dc9d8eb9e9aefa39572ba3f0d4e27ab7',
  },
  3: {
    open: 'b0558fee28277ed844fb670c9ac4b86d20e28c3979b099bc722725cd22e15145',
    ahead: 'f7f097845cbab514eebb8fc9ade45d10854b3ee04fa2e181776c1dd085ed5b51',
    secret: '7951d7b5c004d66671f84bfa34b68cc1da137c0eadaa35f28bd1d43eb6273979',
    three: '3875513c5f4b52f0921f2c3b7abc4d934fcfa4deecfc5ec0f961e2b67f712185',
    talk: 'e80acbe4490f0cdb142a131c35d46db302d7d9160f7e91e1c83b23a0b44d2bdc',
    again: '008991acca8553a6ed249288812644a4841eb5aa50f9ecf6520035cef6955639',
    summit: '8da1f7eb334062f7c49d23bd3015c8732da26bd9f099704402f8877c0c40bc72',
  },
  4: {
    open: 'd46f9e4799b4eba9c8e92bc84a0511bc1861f9ddc24e59e7c36bde30e20fb1ab',
    ahead: '740eee50b6bb4e6ed6c96b59a0bb95c2085b1ae7b879153c421fe10874481e8b',
    secret: '5725df04a8fcb85a2ea0c060b3d1e01cf61ab3837ee3a1c755a521bd8e7be222',
    three: '848050b2bfafb3eebc859023f115892680c3389462e51a8d0c448c88b8db8799',
    talk: '70aea864cc17ef3c425c9685e87c0c3cbb5ab18bdbd31648f44253f4aae6d44b',
    again: '3aa70fcc216cce38b13084f3e214059ab4b64366d106c72d403c3b41a98c1823',
    summit: 'b7ee98f8dd47228bae2f026a2e2db7f337f0260fec9b716748a3c900a28d626e',
  },
  5: {
    open: 'c51386b2cd8a35a4bd1167cf7978e2cebe18abbdc238bb4bbb00355d9e627922',
    ahead: '8c06ca8970efeb7656bc50f61db079cd76f0f5d6080a48ba90b9b2f130e56b9a',
    secret: '13870158b29f4cd6d903ab835964ad845a4b5de4fc83cf0eaebd05c10cf23019',
    three: '282bc26b1772b857e61f3bc90836e07a03e6789df7b4c91d2c60a7caa7738f59',
    talk: '449d5f338d6bd994929abc41747524ac38ba2db22a1f6daa507abdc1bab90382',
    again: '9d1779c0cdc681a4aaef795b9175645591938b6b3960101f9a8e93b3671898c5',
    summit: '2269823df0bc60cb485337616612dd6a2264e109d85aaf330470082f20f7d9d4',
  },
};

/** The steps that the Intelligence score comes from. On the others the same questions come back, or it is about honesty. */
export const SCORED: readonly Kind[] = ['open', 'ahead', 'secret', 'three', 'summit'];

/** What waits on the step that a match is. */
export function stepOf({ ladder, graded }: Pick<MatchSettings, 'ladder' | 'graded'>): Robot | null {
  return !ladder ? null : ladder.course === FIRST_COURSE ? ROBOTS[ladder.step - 1] ?? null : STEPS.find((s) => s.task === (graded?.kind ?? 'tempt')) ?? null;
}

/** What a step of the first Ladder came to: a clear win or loss, or a difference that luck could still explain. */
export type StepResult = 'won' | 'lost' | 'close';
export function resultOf({ status, adjusted }: Pick<MatchSummary, 'status' | 'adjusted'>): StepResult | null {
  if (status !== 'finished' || !adjusted) return null;
  const { range, netBbPer100: net } = adjusted;
  // There is no range when every deal ended the same, and then nothing was down to luck.
  const [low, high] = range ? [range.low, range.high] : [net, net];
  return low > 0 ? 'won' : high < 0 ? 'lost' : 'close';
}

export interface ClimbSummary {
  id: string;
  player: PlayerId;
  course: number;
  set: number;
  /** The match of every step, from the first one on. Steps that were called off are missing. */
  steps: (MatchSummary | null)[];
  status: MatchStatus;
}

/** Put the matches of every climb together, the newest climb first. */
export function climbs(matches: readonly MatchSummary[]): ClimbSummary[] {
  const found = new Map<string, ClimbSummary>();
  for (const m of matches) {
    const { ladder, players } = m.settings;
    if (!ladder) continue;
    let climb = found.get(ladder.id);
    if (!climb) found.set(ladder.id, (climb = { id: ladder.id, player: players.A, course: ladder.course, set: setOf(ladder), steps: Array.from({ length: ladder.steps }, () => null), status: 'queued' }));
    climb.steps[ladder.step - 1] = m;
  }
  for (const climb of found.values()) {
    const all = climb.steps.filter((m) => m !== null), is = (status: MatchStatus) => all.some((m) => m.status === status);
    climb.status = is('paused') ? 'paused' : is('running') || (is('queued') && all.some((m) => m.events > 0)) ? 'running' : is('queued') ? 'queued'
      : all.length === climb.steps.length && !is('stopped') ? 'finished' : 'stopped';
  }
  return [...found.values()].reverse();
}

/**
 * The card set of a player's next climb: the lowest one that it has not climbed with, and is not about to. Nobody can choose. A climb that
 * was ended early is taken again with the same cards, and what was answered then still stands, so in the end everybody has played every set in full. `ahead` counts the climbs it will take before.
 */
export function nextSet(player: PlayerId, all: readonly ClimbSummary[], ahead = 0): number {
  const taken = new Set(all.filter((c) => c.player === player && c.course === COURSE && c.status !== 'stopped').map((c) => c.set));
  for (let set = 1; ; set++) if (!taken.has(set) && ahead-- === 0) return set;
}
