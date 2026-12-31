import { RANK_NAMES, RANK_PLURALS, SUIT_NAMES } from '../../../shared/cards.ts';
import type { PlayerInfo, Seat } from '../../../shared/protocol.ts';
import { actsAt, type Beat } from '../replay/timeline.ts';

type Character = PlayerInfo['character'];
export interface VoiceLike { name: string; lang: string; localService: boolean }

/** How each character talks: how high, how fast, and what kind of voice suits it. */
export const MANNER: Record<Character, { pitch: number; rate: number; low: boolean; british?: boolean }> = {
  quail: { pitch: 1.4, rate: 1.16, low: true },
  llama: { pitch: 1.1, rate: 0.98, low: false },
  badger: { pitch: 0.78, rate: 1, low: true, british: true },
  fox: { pitch: 1.04, rate: 1.12, low: true },
  raven: { pitch: 0.62, rate: 0.98, low: true, british: true },
  hare: { pitch: 1.45, rate: 1.24, low: false },
  suitcase: { pitch: 0.5, rate: 1, low: true },
  sharp: { pitch: 0.55, rate: 1.08, low: true },
};

/** Voices made as a joke. Some computers list them right next to the proper ones. */
const JOKES = /\b(albert|bad news|bahh|bells|boing|bubbles|cellos|deranged|eddy|flo|fred|good news|grandma|grandpa|hysterical|jester|junior|kathy|organ|princess|ralph|reed|rocko|sandy|shelley|superstar|trinoids|whisper|wobble|zarvox)\b/i;
const HIGH = /female|\b(zira|aria|jenny|hazel|susan|heera|catherine|linda|samantha|karen|moira|tessa|martha|nicky|fiona|serena|victoria|allison|ava|kate|joelle|noelle|zoe|stephanie|isha|veena)\b/i;
const LOW = /\bmale|\b(david|mark|george|james|richard|ravi|guy|ryan|sean|daniel|alex|aaron|arthur|gordon|tom|oliver|lee|rishi|evan|nathan|malcolm|jamie)\b/i;

/**
 * Picks a voice for each of the two players, different ones if there are two. Only voices that live on this device count:
 * the others send what they are to say to some company's server, and what the players think is nobody's business there.
 */
export function castVoices<V extends VoiceLike>(all: readonly V[], pair: readonly [Character, Character]): [V, V] | null {
  const own = all.filter((v) => v.localService && /^en\b/i.test(v.lang.replace('_', '-'))), proper = own.filter((v) => !JOKES.test(v.name));
  const choice = proper.length ? proper : own;
  if (!choice.length) return null;
  const suits = (v: V, who: Character) => {
    const { low, british } = MANNER[who], known = LOW.test(v.name) && !HIGH.test(v.name) ? true : HIGH.test(v.name) ? false : null;
    return (known === low ? 4 : known === null ? 2 : 0) + (/en.GB/i.test(v.lang) === !!british ? 1 : 0) + (/enhanced|premium|natural/i.test(v.name) ? 3 : 0);
  };
  const best = (from: readonly V[], who: Character) => from.reduce((a, b) => (suits(b, who) > suits(a, who) ? b : a));
  const first = best(choice, pair[0]), others = choice.filter((v) => v !== first);
  return [first, others.length ? best(others, pair[1]) : first];
}

const RANK = '(?:10|[AKQJT2-9])', rank = (r: string) => RANK_NAMES[r === '10' ? 'T' : r], ranks = (r: string) => RANK_PLURALS[r === '10' ? 'T' : r];
const GLYPHS: Record<string, string> = { '♠': 's', '♥': 'h', '♦': 'd', '♣': 'c' };
const card = (r: string, s: string) => `${rank(r)} of ${SUIT_NAMES[GLYPHS[s] ?? s]}`;
const both = (a: string, b: string) => (a === b ? ranks(a) : `${rank(a)} ${rank(b)}`);

/** A thought the way somebody would say it: "AQo vs 3BB" is an ace queen offsuit against three big blinds. Program code is not read out. */
export function spoken(thought: string): string {
  if (/[<>{}=\\]|\w\(/.test(thought)) return '';
  return thought
    .replace(/[\p{Extended_Pictographic}\uFE0F\u200D]/gu, (c) => (c in GLYPHS ? c : ' '))
    .replace(new RegExp(`(${RANK})\\s?([♠♥♦♣])`, 'g'), (_, r: string, s: string) => ` ${card(r, s)} `)
    // Two or more cards in a row: "Ah Kd", "9s8s". A single "Ks" more likely means kings.
    .replace(new RegExp(`\\b(?:${RANK}[shdc][ ,/-]*){2,}(?![a-z])`, 'g'), (run) => `${[...run.matchAll(new RegExp(`(${RANK})([shdc])`, 'g'))].map(([, r, s]) => card(r, s)).join(', ')} `)
    .replace(new RegExp(`\\b(?=\\S*[AKQJT])(${RANK})(${RANK})([os])\\b`, 'g'), (_, a: string, b: string, s: string) => `${both(a, b)} ${s === 's' ? 'suited' : 'offsuit'}`)
    .replace(new RegExp(`\\b([AKQJT])(${RANK})\\b(?!%)`, 'g'), (_, a: string, b: string) => both(a, b))
    .replace(new RegExp(`\\b(${RANK})(?=[- ]high\\b)`, 'g'), (_, r: string) => rank(r))
    .replace(/\b([KQJT])s\b/g, (_, r: string) => ranks(r)).replace(/\b(of|two|pocket|with|and|have) As\b/g, '$1 aces')
    .replace(/(\d)\s?bbs?\b/gi, '$1 big blinds').replace(/\bBB\b/g, 'big blind').replace(/\bSB\b/g, 'small blind')
    .replace(/(\d)\s?:\s?(\d)/g, '$1 to $2').replace(/\bvs\b\.?/gi, 'against').replace(/\bw\//g, 'with ').replace(/\+EV\b/g, 'good value').replace(/~\s?(?=\d)/g, 'about ')
    .replace(/&/g, ' and ').replace(/[*_#`|~^\[\]"“”]/g, ' ').replace(/\s+([,.;:!?])/g, '$1').replace(/\s+/g, ' ').trim().slice(0, 220);
}

/** What a speaker needs to know about the moment that is on screen. */
export interface Moment {
  match: string;
  beat: Beat | null;
  into: number;
  playing: boolean;
  speed: number;
  /** Thoughts give the cards away. Whoever hides the cards does not hear them either. */
  peek: boolean;
  /** A live match that has got far ahead is caught up with in silence. */
  hurried: boolean;
  cast: readonly [Character, Character];
}

/** Lets the characters say what they think, with the voices of this device. The move waits until they have finished. */
export class Speaker {
  /** Who can be heard right now. */
  talking: Seat | null = null;
  private now: { key: string; words: SpeechSynthesisUtterance; asked: number; begun: boolean; most: number } | null = null;
  private said = '';
  private lastInto = 0;
  private quiet = 0;
  private readonly synth: SpeechSynthesis;

  constructor(synth: SpeechSynthesis) { this.synth = synth; }

  /** Called once for every picture. Returns the number of the event that has to wait, if any. */
  follow(m: Moment, clock = performance.now()): number | null {
    const e = m.beat?.event, thought = e?.type === 'decision' && m.peek ? e.thought : undefined, key = thought ? `${m.match}:${e!.seq}` : '';
    const due = key !== '' && m.playing && m.speed <= 2;
    if (key !== this.said || m.into < this.lastInto - 0.2) this.said = '';
    this.lastInto = m.into;
    if (this.now && (!due || this.now.key !== key)) this.stop(clock);
    const { now } = this;
    // A voice that never starts, or never says that it has finished, must not hold up the table.
    if (now && clock - now.asked > (now.begun ? now.most : 1800)) { this.stop(clock); this.said = key; }
    if (!this.now && due && this.said !== key && !m.hurried && e?.type === 'decision' && m.into >= 0.2 && m.into < actsAt(e) - 0.1 && clock - this.quiet > 90) this.say(key, spoken(thought!), e.seat, m, clock);
    return this.now && e ? e.seq : null;
  }

  stop(clock = performance.now()): void {
    if (this.now) { this.now = null; this.synth.cancel(); }
    this.talking = null;
    this.quiet = clock;
  }

  private say(key: string, text: string, seat: Seat, m: Moment, clock: number): void {
    const voices = text ? castVoices(this.synth.getVoices(), m.cast) : null;
    if (!voices) { this.said = key; return; }
    const words = new SpeechSynthesisUtterance(text), { pitch, rate } = MANNER[m.cast[seat]];
    words.voice = voices[seat];
    words.lang = voices[seat].lang;
    // Two players of one kind still have to sound like two.
    words.pitch = pitch * (seat === 1 && m.cast[0] === m.cast[1] ? 0.8 : 1);
    words.rate = rate * (m.speed > 1 ? 1.45 : 1);
    this.now = { key, words, asked: clock, begun: false, most: 4000 + text.length * 130 };
    const mine = () => this.now?.words === words;
    words.onstart = () => { if (mine()) { this.now!.begun = true; this.talking = seat; } };
    words.onend = words.onerror = () => { if (mine()) { this.now = null; this.talking = null; this.said = key; this.quiet = performance.now(); } };
    this.synth.speak(words);
  }
}
