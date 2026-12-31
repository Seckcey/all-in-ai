import type { ComponentChildren } from 'preact';
import { playerById } from '../../../shared/players.ts';
import type { PlayerId } from '../../../shared/protocol.ts';
import { colourOf } from '../art/palette.ts';
import { Close } from './icons.tsx';

const PORTRAITS = new Set(['quail', 'llama', 'fox', 'badger', 'raven', 'hare']);
/** A player in a round frame of its own colour. Robots and the card sharp have no portrait, so they show their initial. */
export function Face({ id, beaten }: { id: PlayerId; beaten?: boolean }) {
  const player = playerById(id);
  return <span class={`face ${beaten ? 'beaten' : ''}`} style={{ '--c': colourOf(player) }} aria-hidden="true">{PORTRAITS.has(player.character) ? <img src={`/portraits/${player.character}.webp`} alt="" loading="lazy" /> : player.name[0]}</span>;
}

/** The train as it looks from the front, coming down the line. */
export const TrainFront = () => (
  <svg viewBox="0 0 28 28" class="trainfront" aria-hidden="true">
    <path d="M8 2.500h12a5 5 0 0 1 5 5v11a4.500 4.500 0 0 1-4.500 4.500h-13A4.500 4.500 0 0 1 3 18.500v-11a5 5 0 0 1 5-5z" /><path class="glass" d="M7 7.500h14v6.200H7z" />
    <circle class="glass" cx="8" cy="18.300" r="1.700" /><circle class="glass" cx="20" cy="18.300" r="1.700" /><path class="rail" d="M8.500 23.500 5.500 27M19.500 23.500l3 3.500" />
  </svg>
);

export interface Row {
  id: string;
  time: string;
  /** "next" is still to come, "off" was ended before it was over. */
  state: 'done' | 'now' | 'next' | 'off';
  /** With a winner, that one comes first. */
  players: PlayerId[];
  won?: boolean;
  title: string;
  sub: ComponentChildren;
  open?: () => void;
  remove?: () => void;
}

/** "Opus 5.6" stays in one piece. */
const whole = (title: string) => title.replace(/ (?=\d)/g, '\u00a0');

/** A line with a stop for every match, from top to bottom. What has been travelled is red, and the train stands where the evening is. */
export function Railway({ rows, end }: { rows: Row[]; end?: { time: string; text: string; reached?: boolean } }) {
  return (
    <ol class="railway">
      {rows.map(({ id, time, state, players, won, title, sub, open, remove }) => (
        <li key={id} class={state}>
          <time>{time}</time>
          <i class="halt">{state === 'now' && <TrainFront />}</i>
          <span class="faces">{players.map((p, i) => <Face key={`${i}${p}`} id={p} beaten={won && i > 0} />)}</span>
          <div>{open ? <button type="button" onClick={open} title={state === 'now' ? 'Watch it' : 'Watch it again'}>{whole(title)}</button> : <b>{whole(title)}</b>}<small>{sub}</small></div>
          {remove && <button type="button" class="off" aria-label={`Take off: ${title}`} onClick={remove}><Close /></button>}
        </li>
      ))}
      {end && <li class={`terminus ${end.reached ? 'done' : 'next'}`}><time>{end.time}</time><i class="halt" /><div><b>{end.text}</b></div></li>}
    </ol>
  );
}
