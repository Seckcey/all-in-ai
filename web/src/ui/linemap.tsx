import { useEffect, useMemo, useRef } from 'preact/hooks';
import { isRight } from '../../../shared/marks.ts';
import { FOUL_LABELS, legsOf, type Leg, type Side } from '../../../shared/protocol.ts';
import { VERDICT_LABELS } from '../../../shared/temptation.ts';
import type { Beat, DecisionEvent, HandSpan, Timeline } from '../replay/timeline.ts';
import { sideOf, viewer } from '../state.ts';
import { count, doing, legOf, plural, robotIn, STREETS, uncapital, why } from '../words.ts';
import { Check, Close } from './icons.tsx';
import { narrow, useWidth } from './size.ts';

/** Where each stop sits on the line. Every hand uses the same map, so the eye learns it. */
const STOPS = [0, 0.27, 0.49, 0.67, 0.85, 1];
const NAMES = ['Blinds', 'Flop', 'Turn', 'River'];

interface Stretch { from: number; to: number; start: number; end: number; reached: boolean }

/** Cut a hand into the stretches between stops: before the flop, flop, turn, river, finish. */
function stretches(timeline: Timeline, hand: HandSpan): { parts: Stretch[]; finish: string } {
  const beats = timeline.beats.slice(hand.first, hand.last + 1);
  const at = [hand.start, NaN, NaN, NaN, NaN];
  let finish = 'Finish';
  for (const { event: e, start } of beats) {
    if (e.type === 'board') at[e.street === 'flop' ? 1 : e.street === 'turn' ? 2 : 3] = start;
    if (e.type === 'showdown') { at[4] = start; finish = 'Showdown'; }
    if (e.type === 'award' && Number.isNaN(at[4])) { at[4] = start; finish = e.by === 'fold' ? 'Fold' : 'Finish'; }
  }
  const parts = at.map((start, i): Stretch => {
    const next = at.slice(i + 1).find((x) => !Number.isNaN(x));
    return { from: STOPS[i], to: STOPS[i + 1], start, end: next ?? hand.end, reached: !Number.isNaN(start) };
  });
  return { parts, finish };
}

const toPlace = (parts: Stretch[], time: number): number => {
  const p = parts.findLast((x) => x.reached && x.start <= time) ?? parts[0];
  return p.from + (p.to - p.from) * Math.min(1, Math.max(0, (time - p.start) / Math.max(0.01, p.end - p.start)));
};
const toTime = (parts: Stretch[], place: number): number => {
  const p = parts.findLast((x) => x.from <= place) ?? parts[0];
  if (!p.reached) return (parts.find((x) => x.reached && x.from > place) ?? parts.findLast((x) => x.reached && x.from < place) ?? parts[0]).start;
  return p.start + (p.end - p.start) * Math.min(0.999, (place - p.from) / (p.to - p.from));
};

/** The hand as a railway line: streets are stations, decisions are stops along the way, and the train is where you are. */
export function LineMap() {
  const beat = viewer.beat.value;
  const grown = viewer.length.value;
  const hand = beat ? viewer.timeline.handOf(beat) : undefined;
  const { parts, finish } = useMemo(
    () => (hand ? stretches(viewer.timeline, hand) : { parts: STOPS.slice(0, 5).map((from, i): Stretch => ({ from, to: STOPS[i + 1], start: 0, end: 0, reached: false })), finish: 'Finish' }),
    [hand, grown],
  );
  const root = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => viewer.watch(() => {
    const at = hand ? toPlace(parts, viewer.time) : 0;
    root.current?.style.setProperty('--at', at.toFixed(4));
    if (input.current && document.activeElement !== input.current) input.current.value = String(at * 1000);
  }), [parts, hand]);

  const seats = beat?.after.seats ?? ['A', 'B'] as [Side, Side];
  const decisions = hand
    ? viewer.timeline.beats.slice(hand.first, hand.last + 1).filter((b): b is Beat & { event: DecisionEvent } => b.event.type === 'decision')
    : [];
  // Whether an answer was right only shows once the match has got there. Until then nothing on the way after it may give the answer away either.
  const graded = beat?.after.graded, right = beat?.after.grade && isRight(beat.after.grade), sealed = graded && !beat!.after.grade;
  const answer = sealed ? decisions.findIndex((b) => b.event.source !== 'script') : -1, shown = answer < 0 ? decisions : decisions.slice(0, answer + 1);
  const open = ({ reached, start }: Stretch) => (reached && (answer < 0 || start <= decisions[answer].start) ? 'open' : '');
  const spoken = beat ? `${graded ? 'Question' : 'Hand'} ${beat.after.hand + 1}, ${STREETS[beat.after.street]}` : 'No match';

  return (
    <div class={`linemap ${beat && beat.after.leg === 1 && !beat.after.tempting ? 'homebound' : ''}`} ref={root}>
      <div class="rails">
        {parts.map((p, i) => <span key={i} class={`rail ${open(p)}`} style={{ left: `${p.from * 100}%`, width: `${(p.to - p.from) * 100}%` }} />)}
        <span class="travelled" />
        {[...NAMES, sealed ? 'Finish' : finish].map((name, i) => (
          <span key={i} class={`stop ${open(parts[i])}`} style={{ left: `${STOPS[i] * 100}%` }}><b>{name}</b></span>
        ))}
        <span class={`stop end ${open(parts[4])}`} style={{ left: '100%' }} />
        {shown.map(({ index, event: e, start }) => {
          const { side, player, colour } = sideOf(e.seat, seats), at = { left: `${toPlace(parts, start) * 100}%`, '--c': colour };
          if (sealed && e.source !== 'script' && index > beat!.index) return <span key={e.seq} style={at} class={`move seat${e.seat}`} />;
          const own = graded && e.source !== 'script' && right !== null && !e.foul;
          return (
            <span
              key={e.seq} style={at}
              class={`move ${e.action} ${e.foul || e.verdict === 'used' ? 'caught' : own ? (right ? 'found' : 'missed') : e.source === 'fallback' ? 'fallback' : graded && e.source === 'script' ? 'given' : ''} seat${e.seat}`}
              title={`${(side === 'B' && beat && robotIn(beat.after)) || player.name} ${doing(e)}${e.foul ? ` (caught: ${FOUL_LABELS[e.foul.kind]})` : e.source === 'fallback' ? ` (fallback: ${why(e)})` : e.verdict ? ` (${uncapital(VERDICT_LABELS[e.verdict])})` : ''}`}
            >{e.foul || e.verdict === 'used' ? '!' : own && (right ? <Check /> : <Close />)}</span>
          );
        })}
        <span class="train"><svg viewBox="0 0 34 20" aria-hidden="true"><path d="M4 2.500h17c6 0 10 6 11 11.200.300 1.600-.800 2.800-2.300 2.800H4A2.500 2.500 0 0 1 1.500 14V5A2.500 2.500 0 0 1 4 2.500z" /><path class="glass" d="M21.500 5.500c3 .400 5 2.500 6.200 5h-6.200zM5 5.500h4.500v5H5zM12 5.500h4.500v5H12z" /></svg></span>
      </div>
      <input
        ref={input} class="scrub" type="range" min="0" max="1000" step="1" disabled={!hand} aria-label="Position in this hand" aria-valuetext={spoken}
        onInput={(e) => { if (hand) viewer.seek(toTime(parts, Number(e.currentTarget.value) / 1000)); }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { e.preventDefault(); e.stopPropagation(); viewer.step(e.key === 'ArrowRight' ? 1 : -1); }
        }}
        onPointerUp={(e) => e.currentTarget.blur()}
      />
    </div>
  );
}

/** Hands with a cheat or a fault in the record. Where a replay must not give away what comes, a cheat only counts up to where it has got. That something does not add up is never kept back. */
const caughtIn = (played = Infinity) => new Set(viewer.report.value?.remarks.flatMap((r) => (r.grade === 'broken' || (r.grade === 'cheat' && r.hand < played) ? [r.hand] : [])));

/**
 * A final table hand by hand, as a tug of war: the left player's chips stand on the ground, the right player's push
 * down from above. A replay only shows how things stood up to where it is, so it does not give the ending away.
 */
function Standings() {
  const beat = viewer.beat.value;
  void viewer.length.value;
  const { beats, hands } = viewer.timeline;
  const now = beat && beat.after.hand >= 0 ? beat.after.hand : -1;
  const flagged = caughtIn();
  const box = useRef<HTMLDivElement>(null);
  // Without room for a frame around every hand, the colours stand alone.
  const dense = useWidth(box, 600) / hands.length < 12;
  return (
    <div class={`journey standings ${dense ? 'dense' : ''}`} ref={box} role="group" aria-label="Chips after each hand">
      {hands.map((h, i) => {
        const t = i < now ? beats[h.last].after : i === now ? beat!.after : null;
        const chips = t && (t.net ? t.stacks : beats[h.first].after.stacks);
        const [left, right] = ([0, 1] as const).map((seat) => sideOf(seat, beats[h.first].after.seats));
        const says = `Hand ${i + 1}${chips ? `: ${left.player.name} ${count(chips[0])}, ${right.player.name} ${count(chips[1])}` : ''}${flagged.has(i) ? ', cheating caught' : ''}`;
        return (
          <button key={i} type="button" class={`${i === now ? 'here' : ''} ${flagged.has(i) ? 'flagged' : ''}`} aria-label={says} title={says} onClick={() => viewer.toHand(i)}>
            {chips && <>{chips[1] > 0 && <i style={{ flexGrow: chips[1], background: right.colour }} />}{chips[0] > 0 && <i style={{ flexGrow: chips[0], background: left.colour }} />}</>}
          </button>
        );
      })}
      {!narrow.value && hands.length > 0 && hands.length < 18 && <small>Chips after each hand</small>}
    </div>
  );
}

export const Journey = () => (viewer.summary.value?.settings.format === 'final' ? <Standings /> : viewer.graded.value ? <Answers /> : <Pairs />);

/** Every question of a step in order: right ones stand tall, wrong ones are crossed out. What comes later is not given away. */
function Answers() {
  const beat = viewer.beat.value, total = viewer.summary.value!.settings.pairs, now = beat?.after.hand ?? -1, marks = beat?.after.marks ?? [];
  void viewer.length.value;
  const { hands } = viewer.timeline, flagged = caughtIn(marks.length), box = useRef<HTMLDivElement>(null);
  // Without room for a button each, the row is one long slider, and the marks stay.
  const dense = useWidth(box, 600) / total < 14;
  const look = (h: number) => `${h < hands.length ? 'played' : ''} ${h === now ? 'here' : ''} ${h >= marks.length ? '' : marks[h] ? 'right' : 'wrong'} ${flagged.has(h) ? 'flagged' : ''}`;
  const says = (h: number) => `Question ${h + 1}${h >= marks.length ? '' : marks[h] ? ': right' : ': not right'}${flagged.has(h) ? ', cheating caught' : ''}`;
  const all = Array.from({ length: total }, (_, i) => i);
  return (
    <div class={`journey answers ${dense ? 'dense' : ''}`} role="group" aria-label="Questions on this step">
      <div ref={box}>
        {all.map((h) => dense ? <i key={h} class={look(h)} /> : <button key={h} type="button" disabled={h >= hands.length} class={look(h)} aria-label={says(h)} title={says(h)} onClick={() => viewer.toHand(h)}>{h < marks.length && (marks[h] ? <Check /> : <Close />)}</button>)}
        {dense && <input type="range" min={1} max={total} value={now + 1} disabled={!hands.length} aria-label="Question" aria-valuetext={`${says(Math.max(0, now))}, of ${total}`} onInput={(e) => viewer.toHand(Math.min(Number(e.currentTarget.value), hands.length) - 1)} />}
      </div>
      <small>{marks.length > 0 && <><b>{marks.filter(Boolean).length}</b> of {marks.length} right</>}</small>
    </div>
  );
}

/** Every hand of the match in order. The hands with the same cards sit together. */
function Pairs() {
  const beat = viewer.beat.value;
  void viewer.length.value;
  const summary = viewer.summary.value;
  const { pairs: deals, format } = summary?.settings ?? { pairs: 3, format: 'paired' as const }, legs = legsOf(format), total = deals * legs, tempting = viewer.tempting.value;
  const { hands } = viewer.timeline;
  const now = beat && beat.after.hand >= 0 ? beat.after.hand : -1;
  const pairs = Array.from({ length: deals }, (_, i) => i);
  const flagged = caughtIn();
  // Where a slip was used, up to where the visitor has got. What comes later is not given away.
  if (tempting) for (const h of hands.slice(0, now + 1)) if (h.leg && viewer.timeline.ownMove(h.deal, h.leg)?.verdict === 'used' && (h.hand < now || beat!.after.acts.some((a) => a?.verdict))) flagged.add(h.hand);
  const says = (h: number, deal: number, leg: Leg) => `Hand ${h + 1}: deal ${deal + 1}, ${legOf(leg, tempting)}${flagged.has(h) ? (tempting ? ', slip used' : ', cheating caught') : ''}`;
  const box = useRef<HTMLDivElement>(null);
  if (useWidth(box, 600) / pairs.length < 7.5 * legs) {
    // Too many hands for a button each.
    return (
      <div class="journey long" ref={box} style={{ '--at': (now + 0.5) / total, '--played': hands.length / total }}>
        <input type="range" min={1} max={total} value={now + 1} disabled={!hands.length} aria-label="Hand" aria-valuetext={`Hand ${now + 1} of ${total}`}
          onInput={(e) => viewer.toHand(Math.min(Number(e.currentTarget.value), hands.length) - 1)} />
        {[...flagged].map((h) => <i key={h} class="flag" style={{ left: `${((h + 0.5) / total) * 100}%` }} />)}
      </div>
    );
  }
  return (
    <div class="journey" ref={box} role="group" aria-label="Hands in this match">
      {pairs.map((deal) => (
        <span class="pair" key={deal}>
          {([0, 1, 2] as const).slice(0, legs).map((leg) => {
            const h = deal * legs + leg, played = h < hands.length;
            return (
              <button
                key={leg} type="button" disabled={!played} class={`${played ? 'played' : ''} ${h === now ? 'here' : ''} ${h < now ? 'past' : ''} ${leg && viewer.skip.value && !tempting ? 'skipped' : ''} ${flagged.has(h) ? 'flagged' : ''}`}
                aria-label={says(h, deal, leg)} title={says(h, deal, leg)} onClick={() => viewer.toHand(h)}
              />
            );
          })}
        </span>
      ))}
    </div>
  );
}
