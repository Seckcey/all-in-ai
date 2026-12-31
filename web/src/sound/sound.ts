import { computed, signal } from '@preact/signals';
import { playerById } from '../../../shared/players.ts';
import { nextRemark, remark } from '../commentator.ts';
import { keep, recall } from '../engine/keep.ts';
import { page, viewer } from '../state.ts';
import type { Player } from './player.ts';
import { castVoices, Speaker } from './speech.ts';

/** Whether this visitor wants to hear the carriage. It is quiet until somebody asks. */
export const sound = signal(recall('sound') === 'on');
/** Browsers stay silent until a page has been touched, so a wish from the last visit has to wait for that. */
export const held = signal(sound.value);
export const voices = signal(recall('voices') !== 'off');
/** Whether this device has a voice of its own that can speak English. Null as long as nobody has asked. */
export const canSpeak = signal<boolean | null>(null);
/** Whether what is said can be heard and not just read. */
export const aloud = computed(() => sound.value && !held.value && voices.value && canSpeak.value === true);

const synth = 'speechSynthesis' in window ? speechSynthesis : null;
const speaker = synth && new Speaker(synth);
let context: AudioContext | null = null, player: Player | null = null, rest = 0;

const count = () => { if (synth) canSpeak.value = castVoices(synth.getVoices(), ['fox', 'badger']) !== null; else canSpeak.value = false; };

/** Has to run inside a click or a key press, or the browser will not allow any of it. */
function wake(): void {
  held.value = false;
  clearTimeout(rest);
  if (!context) {
    // Without this an iPhone with its ringer off stays silent, although somebody has just asked for sound.
    const session = (navigator as { audioSession?: { type: string } }).audioSession;
    if (session) session.type = 'playback';
    context = new AudioContext({ latencyHint: 'interactive' });
    const mine = context;
    void import('./player.ts').then(({ Player }) => { player = new Player(mine); player.volume(sound.peek() ? LOUD : 0); }).catch((error) => { console.error(error); });
    if (synth) { count(); synth.addEventListener?.('voiceschanged', count); synth.speak(new SpeechSynthesisUtterance('')); } else count();
  }
  void context.resume();
  player?.volume(LOUD);
}
const LOUD = 1.5;

export function toggleSound(): void {
  if (sound.peek() && !held.peek()) {
    sound.value = false;
    speaker?.stop();
    player?.volume(0);
    // Once it has faded out, the browser can stop working on it.
    rest = window.setTimeout(() => void context?.suspend(), 900);
  } else {
    sound.value = true;
    wake();
  }
  keep('sound', sound.peek() ? 'on' : null);
}

export function toggleVoices(): void {
  voices.value = !voices.peek();
  if (!voices.peek()) speaker?.stop();
  keep('voices', voices.peek() ? null : 'off');
}

if (held.peek()) {
  const first = () => { for (const kind of KINDS) removeEventListener(kind, first, true); if (held.peek()) wake(); }, KINDS = ['pointerup', 'keydown'] as const;
  for (const kind of KINDS) addEventListener(kind, first, true);
}
// Nobody wants to look for the tab that is making a noise.
document.addEventListener('visibilitychange', () => {
  if (!context || !sound.peek()) return;
  if (document.hidden) { speaker?.stop(); viewer.until = null; void context.suspend(); } else void context.resume();
});
addEventListener('pagehide', () => speaker?.stop());

/** Which seat is speaking, for the picture. */
export const talking = () => speaker?.talking ?? null;

/** Called once for every picture, right after the match has moved on. */
export function hear(jolted: boolean): void {
  if (!context || !sound.peek() || document.hidden) { viewer.until = null; return; }
  const near = page.peek() === 'table', found = viewer.timeline.at(viewer.time), players = viewer.summary.peek()?.settings.players;
  if (speaker && players) {
    const seats = found?.beat.after.seats ?? ['A', 'B'], note = remark.peek();
    // Where the players speak for themselves, the commentator only speaks up when it matters. The rest can be read.
    const { format, talk } = viewer.summary.peek()!.settings, crowded = talk || (format === 'final' && viewer.peek.peek());
    viewer.until = speaker.follow({
      match: viewer.id.peek() ?? '', beat: found?.beat ?? null, into: found?.into ?? 0, playing: viewer.playing.peek() && near && voices.peek(), speed: viewer.speed.peek(), peek: viewer.peek.peek(),
      hurried: viewer.live.peek() && viewer.timeline.duration - viewer.time > 10, cast: [playerById(players[seats[0]]).character, playerById(players[seats[1]]).character],
      time: viewer.time, remark: note && crowded && note.weight < 2 ? null : note, next: nextRemark,
    });
  }
  player?.follow({
    timeline: viewer.timeline, time: viewer.time, playing: viewer.playing.peek(), speed: viewer.speed.peek(), peek: viewer.peek.peek(), emergedAt: viewer.emergedAt, near, jolted, talking: speaker?.busy ?? false,
  });
}
