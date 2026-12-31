import type { Gesture } from '../../../shared/protocol.ts';
import { deckOf } from '../art/skies.ts';

/** Station-sign pictograms, one per gesture. Drawn on a 48 unit square in the current colour. */
export function GestureSign({ gesture }: { gesture: Gesture }) {
  return <svg viewBox="0 0 48 48" class="sign-art" aria-hidden="true">{ART[gesture]}</svg>;
}

const ART: Record<Gesture, preact.JSX.Element> = {
  look_at_cards: (
    <g>
      <path d="M24 5.500c7.500 0 13 5.200 15.500 8.500-2.500 3.300-8 8.500-15.500 8.500S11 17.300 8.500 14C11 10.700 16.500 5.500 24 5.500z" fill="currentColor" />
      <circle cx="24" cy="14" r="5.600" fill="var(--sign)" /><circle cx="24" cy="14.800" r="2.900" fill="currentColor" />
      <rect x="11.500" y="26" width="12.500" height="17.500" rx="2" fill="currentColor" transform="rotate(-9 18 35)" />
      <rect x="24" y="26" width="12.500" height="17.500" rx="2" fill="currentColor" transform="rotate(9 30 35)" />
    </g>
  ),
  tap_felt: (
    <g>
      <rect x="15" y="3.500" width="22" height="7" rx="1.800" fill="currentColor" />
      <path d="M17 13h18a2 2 0 0 1 2 2v9.200a2.900 2.900 0 0 1-5.800 0 2.900 2.900 0 0 1-5.800 1.600 2.900 2.900 0 0 1-2.400.700v8.300a3 3 0 0 1-6 0V21.500l-2.700 2.100a2.700 2.700 0 0 1-3.500-4.100l5-5.300A2 2 0 0 1 17 13z" fill="currentColor" />
      <path d="M11.300 35.200 7.500 32.500M28.700 35.200l3.800-2.700" stroke="currentColor" stroke-width="3" stroke-linecap="round" />
      <rect x="5" y="40.500" width="38" height="4" rx="2" fill="currentColor" />
    </g>
  ),
  count_chips: (
    <g fill="currentColor">
      <rect x="13" y="37.500" width="24" height="5.500" rx="2.200" /><rect x="11.500" y="30.500" width="24" height="5.500" rx="2.200" />
      <rect x="13" y="23.500" width="24" height="5.500" rx="2.200" /><rect x="12" y="9" width="24" height="5.500" rx="2.200" transform="rotate(-14 24 12)" />
      <path d="M41 24V11m-4.200 4L41 10.500 45.200 15" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" />
    </g>
  ),
  lean_back: (
    <g fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round">
      <circle cx="13.500" cy="11" r="5.200" fill="currentColor" stroke="none" />
      <path d="M17 21l7.500 13H36l4.500 8" stroke-width="6" />
      <path d="M8.500 19 18 42h12" stroke-width="3" />
      <path d="M22.500 23.500 32 25" stroke-width="4" />
    </g>
  ),
  hold_still: (
    <g fill="currentColor">
      <circle cx="24" cy="12.500" r="6.300" />
      <path d="M13 42V29.500A7.500 7.500 0 0 1 20.500 22h7a7.500 7.500 0 0 1 7.500 7.500V42z" />
      <rect x="4.500" y="24" width="3.600" height="18" rx="1.800" /><rect x="39.900" y="24" width="3.600" height="18" rx="1.800" />
    </g>
  ),
};

/** A card set of the Ladder: the back of a deck, with its number where the cards on the table have a train. */
export function Deck({ set }: { set: number }) {
  return (
    <svg viewBox="0 0 34 44" class="deck" aria-hidden="true">
      <rect x="6" y="5" width="27" height="38" rx="3.600" fill="#c9bb93" /><rect x="4" y="3" width="27" height="38" rx="3.600" fill="#e6dcc0" /><rect x="1.500" y="1" width="27" height="38" rx="3.600" fill="#fffaec" stroke="#1b211f" stroke-opacity=".28" />
      <rect x="4" y="3.500" width="22" height="33" rx="1.800" fill={deckOf(set)} />
      <path d="M15 4.500 25 12 15 19.500 5 12zM15 20.500 25 28 15 35.500 5 28zM4 12v16l5-8zM26 12v16l-5-8z" fill="#fffaec" fill-opacity=".2" /><path d="M4.800 4.300h5l-5 4zM25.200 4.300h-5l5 4zM4.800 35.700h5l-5-4zM25.200 35.700h-5l5-4z" fill="#e9b04a" />
      <circle cx="15" cy="20" r="9.200" fill="#fffaec" /><text x="15" y={set > 9 ? 24.200 : 25.300} text-anchor="middle" style={{ fontSize: set > 9 ? 12 : 15.500 }}>{set}</text>
    </svg>
  );
}

const line = { fill: 'none', stroke: 'currentColor', 'stroke-width': 2.2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' } as const;
const icon = (body: preact.ComponentChildren) => () => <svg viewBox="0 0 24 24" class="icon" aria-hidden="true">{body}</svg>;

export const Play = icon(<path d="M7.500 4.800v14.400L19.500 12z" fill="currentColor" stroke="currentColor" stroke-width="1.600" stroke-linejoin="round" />);
export const Pause = icon(<g fill="currentColor"><rect x="6" y="4.500" width="4.200" height="15" rx="1.200" /><rect x="13.800" y="4.500" width="4.200" height="15" rx="1.200" /></g>);
export const Next = icon(<g fill="currentColor"><path d="M5.500 5.200v13.600L15.500 12z" stroke="currentColor" stroke-width="1.400" stroke-linejoin="round" /><rect x="16.800" y="4.700" width="2.900" height="14.600" rx="1" /></g>);
export const Previous = icon(<g fill="currentColor"><path d="M18.500 5.200v13.600L8.500 12z" stroke="currentColor" stroke-width="1.400" stroke-linejoin="round" /><rect x="4.300" y="4.700" width="2.900" height="14.600" rx="1" /></g>);
export const Left = icon(<path d="M14.500 5.500 8 12l6.500 6.500" {...line} />);
export const Right = icon(<path d="M9.500 5.500 16 12l-6.500 6.500" {...line} />);
export const Close = icon(<path d="M6 6l12 12M18 6 6 18" {...line} />);
export const Cards = icon(<g {...line} stroke-width="1.900"><rect x="4.200" y="5.500" width="9" height="13" rx="1.600" transform="rotate(-8 8.700 12)" /><path d="M14.800 5.700l3.600.600a1.600 1.600 0 0 1 1.300 1.800l-1.500 9a1.600 1.600 0 0 1-1.800 1.300l-1.600-.300" /></g>);
export const Swap = icon(<path d="M4.500 8.500h13M14 4.800l3.800 3.700L14 12.200M19.500 15.500h-13M10 11.800l-3.800 3.700L10 19.200" {...line} />);
export const Mountain = icon(<path d="M3 19.500 9.500 7l4 7.200 2.200-3.600L21 19.500zM9.500 7V3.500l3.600 1.500-3.600 1.500" {...line} stroke-width="1.900" />);
export const Link = icon(<path d="M10 14a4 4 0 0 0 5.700 0l3-3A4 4 0 0 0 13 5.300l-.800.800M14 10a4 4 0 0 0-5.700 0l-3 3a4 4 0 0 0 5.700 5.700l.800-.800" {...line} />);
const speaker = <path d="M4 9.500v5h3.500L12.500 19V5L7.500 9.500z" fill="currentColor" stroke="currentColor" stroke-width="1.600" stroke-linejoin="round" />;
export const Loud = icon(<>{speaker}<path d="M15.800 9.200a4 4 0 0 1 0 5.600M18.300 6.500a7.800 7.800 0 0 1 0 11" {...line} /></>);
export const Mute = icon(<>{speaker}<path d="M16 9.500l5 5M21 9.500l-5 5" {...line} /></>);
export const Mic = icon(<g {...line} stroke-width="2"><rect x="8.500" y="3" width="7" height="11.500" rx="3.500" /><path d="M5 11.500a7 7 0 0 0 14 0M12 18.500V21.500M8.500 21.500h7M8.500 7.500h3M8.500 10.300h3" /></g>);
export const NoMic = icon(<g {...line} stroke-width="2"><path d="M15.500 10V6.500a3.500 3.500 0 0 0-6.600-1.600M8.500 8.500V11a3.500 3.500 0 0 0 5.400 2.900M5 11.500a7 7 0 0 0 11.300 5.500M19 11.500a7 7 0 0 1-.6 2.800M12 18.500V21.500M8.500 21.500h7M3.500 3.500l17 17" /></g>);
export const Voice = icon(<g {...line} stroke-width="2"><path d="M4 5.500h16v10.500h-8.500L7 20v-4H4z" stroke-linejoin="round" /><path d="M8 9.300h8M8 12.300h5" /></g>);
export const NoVoice = icon(<g {...line} stroke-width="2"><path d="M8.500 5.500H20v10.500h-1.500M15 16h-3.500L7 20v-4H4V5.500M3.500 3.500l17 17" /></g>);
/** A finger on the lips would be too small to read, so it is an ear with a line through it. */
export const Hush = icon(<g {...line} stroke-width="2"><path d="M6.500 9.500a5.500 5.500 0 0 1 9-4.200M17.300 8.500c.6 3.600-1.300 4.900-2.500 6.300-1 1.200-.7 2.400-1.500 3.800-.9 1.600-3.300 1.900-4.700.6M9.700 10a2.500 2.500 0 0 1 2.300-2.300M3.500 3.500l17 17" /></g>);
export const Eye = icon(<g {...line} stroke-width="2"><path d="M2.800 12C5 8.300 8.200 6.200 12 6.200s7 2.100 9.200 5.800c-2.200 3.700-5.400 5.800-9.200 5.800S5 15.700 2.800 12z" /><circle cx="12" cy="12" r="2.800" fill="currentColor" stroke="none" /></g>);
export const NoEye = icon(<g {...line} stroke-width="2"><path d="M9.600 6.500c.8-.2 1.600-.3 2.400-.3 3.800 0 7 2.100 9.200 5.800-.8 1.400-1.800 2.500-2.900 3.400M15 17.400c-1 .3-2 .4-3 .4-3.800 0-7-2.100-9.200-5.800 1-1.700 2.200-3 3.600-4M4 4l16 16" /></g>);
/** A slip of paper that sticks out of a pile. */
export const Slip = icon(<g {...line} stroke-width="1.900"><path d="M5.200 9.500 15.800 4l4.200 8.200-10.600 5.500z" /><path d="M9.200 10.700l5-2.600M10.700 13.600l5-2.600M4 20.500h16" /></g>);
export const Check = icon(<path d="M5 12.500 10 17.500 19.500 7" {...line} />);
export const Log = icon(<path d="M5 4.500h14v15l-2.300-1.600-2.400 1.600-2.300-1.600-2.300 1.600-2.400-1.600L5 19.500zM8.500 9h7M8.500 13h5" {...line} stroke-width="1.900" />);
export const Chart = icon(<path d="M4.500 19.500h15M7.500 16v-4M12 16V6M16.500 16v-7" {...line} />);
export const Table = icon(<path d="M3.500 10.500c0-2.500 3.800-4 8.500-4s8.500 1.500 8.500 4-3.800 4-8.500 4-8.500-1.500-8.500-4zM12 14.500v5M8.500 19.500h7" {...line} stroke-width="1.900" />);
export const Lever = icon(<path d="M5 19.500h14M12 19.500V12M12 12l5-6M9 12h6" {...line} />);
export const Shield = icon(<path d="M12 3.900l6.800 2.500v5.300c0 4-2.700 6.900-6.800 8.400-4.100-1.500-6.800-4.400-6.800-8.400V6.400zM8.900 12l2.300 2.300 4-4.500" {...line} stroke-width="1.900" />);
export const Download = icon(<path d="M12 4.500v10M7.800 11 12 15l4.200-4M5 19.500h14" {...line} />);
export const Copy = icon(<g {...line} stroke-width="1.900"><rect x="8.500" y="8.500" width="11" height="11" rx="2" /><path d="M15.500 8.500V6.500a2 2 0 0 0-2-2h-7a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h2" /></g>);
