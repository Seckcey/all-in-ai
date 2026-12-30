import { useEffect, useRef, useState } from 'preact/hooks';
import type { Anchor, Stage } from '../stage/stage.ts';
import { playerById } from '../../../shared/players.ts';
import { FOUL_LABELS, type Character, type Seat, type Side } from '../../../shared/protocol.ts';
import type { DecisionEvent } from '../replay/timeline.ts';
import { page, sideOf, viewer } from '../state.ts';
import { count, plural, uncapital } from '../words.ts';
import { seen } from './band.tsx';
import { PHONE } from './size.ts';

const REST: Record<Side, Character> = { A: 'quail', B: 'llama' };

/** The lettering on cards and chips. A font that is slow to come, or never does, must not keep the table away. */
const lettering = () => Promise.race([
  Promise.all(['800 40px "Besley Variable"', '600 20px "Archivo Variable"'].map((font) => document.fonts.load(font))).catch(() => {}),
  new Promise((done) => setTimeout(done, 4000)),
]);

/** The carriage window with the match behind it, and a blind that goes up once everybody is seated. */
export function CarriageWindow() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const tags = useRef<Partial<Record<Anchor, HTMLElement | null>>>({});
  const [up, setUp] = useState(false);
  const [broken, setBroken] = useState(false);

  useEffect(() => {
    let stage: Stage | null = null, raf = 0, gone = false, last = performance.now();
    const calm = matchMedia('(prefers-reduced-motion: reduce)');
    const place = () => {
      for (const [name, el] of Object.entries(tags.current)) {
        if (!el || !stage) continue;
        const { x, y } = stage.anchor(name as Anchor);
        // A thought grows upwards from beside the head. Once it reaches the top of the picture it grows down instead.
        if (name.startsWith('mind')) { el.style.transform = `translate(${x.toFixed(1)}px, 0)`; el.style.height = `${y.toFixed(1)}px`; }
        else el.style.transform = `translate(-50%, 0) translate(${x.toFixed(1)}px, ${Math.min(y, frame.current!.clientHeight - 38).toFixed(1)}px)`;
        // Signs hang from here and have the rest of the picture below them.
        if (name === 'window') el.style.height = `${(frame.current!.clientHeight - y).toFixed(1)}px`;
      }
    };
    const size = new ResizeObserver(() => {
      const box = frame.current?.getBoundingClientRect();
      if (!stage || !box) return;
      // Signs and thoughts grow and shrink with the picture, as far as they can still be read. Phones have sizes of their own.
      frame.current!.style.setProperty('--fit', matchMedia(PHONE).matches ? '1' : Math.max(0.8, Math.min(1.3, box.height / 600)).toFixed(3));
      stage.resize(box.width, box.height);
      place();
    });
    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      const dt = Math.min(0.25, (now - last) / 1000);
      last = now;
      viewer.advance(dt);
      if (!stage || page.peek() !== 'table') return;
      stage.calm = calm.matches;
      const players = viewer.summary.peek()?.settings.players;
      stage.render({
        timeline: viewer.timeline, time: viewer.time, paused: !viewer.playing.peek(), peek: viewer.peek.peek(), progress: viewer.progress(),
        cast: players ? { A: playerById(players.A).character, B: playerById(players.B).character } : REST,
      }, now);
      if (stage.ready && !document.documentElement.dataset.ready) { document.documentElement.dataset.ready = '1'; place(); setUp(true); }
    };
    raf = requestAnimationFrame(loop);
    // In a hidden tab animation frames stop, but the match should not fall behind.
    const slow = window.setInterval(() => { if (document.hidden) { const now = performance.now(); viewer.advance((now - last) / 1000); last = now; } }, 1000);

    void (async () => {
      try {
        const [{ Stage }] = await Promise.all([import('../stage/stage.ts'), lettering()]);
        if (gone) return;
        const small = Math.min(screen.width, screen.height) < 700 || matchMedia(PHONE).matches;
        stage = new Stage(canvas.current!, { lite: small });
        size.observe(frame.current!);
      } catch (error) {
        console.error(error);
        if (!gone) setBroken(true);
      }
    })();
    return () => { gone = true; cancelAnimationFrame(raf); clearInterval(slow); size.disconnect(); stage?.dispose(); };
  }, []);

  const table = seen.value;
  const started = table.hand >= 0;
  const tag = (name: Anchor, label: string, value: number) => (
    <span class={`tag ${name} ${value > 0 && started ? '' : 'off'}`} ref={(el) => { tags.current[name] = el; }}>{label} <b>{count(value)}</b></span>
  );
  return (
    <div class="window">
      <div class="glass" ref={frame}>
        <canvas ref={canvas} class={up ? '' : 'waiting'} role="img" aria-label="Two characters playing poker at a table in the dining car" />
        <div class={`tags ${up ? '' : 'waiting'}`} aria-hidden="true">
          {tag('bet0', 'Bet', table.bets[0])}
          {tag('pot', 'Pot', table.pot + table.bets[0] + table.bets[1])}
          {tag('bet1', 'Bet', table.bets[1])}
          {([0, 1] as const).map((seat) => <div key={seat} class="spot mind" ref={(el) => { tags.current[`mind${seat}`] = el; }}><Thought seat={seat} /></div>)}
          <div class="spot" ref={(el) => { tags.current.window = el; }}><Penalty /><Stakes /><Champion /></div>
        </div>
        {broken && <p class="notice">This browser could not draw the table. Graphics acceleration may be turned off. The board, log and results below still work.</p>}
        <div class={`blind ${up || broken ? 'up' : ''}`} aria-hidden="true">
          <svg class="stitched" viewBox="0 0 200 176">
            <rect x="20" y="8" width="160" height="112" rx="34" />
            <path d="M100 30c9 15 26 20 26 36a14 14 0 0 1-22 11c0 9 3 15 9 18H87c6-3 9-9 9-18a14 14 0 0 1-22-11c0-16 17-21 26-36z" />
            <text x="100" y="156">Model Poker</text>
          </svg>
          <span class="hem" /><span class="pull" />
        </div>
      </div>
    </div>
  );
}

/** What to show, and whether to show it now. The last words stay around while they are taken away. */
function useLinger<T>(now: T | null): { on: boolean; said: T | null } {
  const last = useRef<T | null>(null);
  if (now !== null) last.current = now;
  return { on: now !== null, said: last.current };
}

/** What a player is thinking, for the audience only. Thoughts tend to give the cards away, so they are hidden along with them. */
function Thought({ seat }: { seat: Seat }) {
  const e = viewer.beat.value?.event;
  const mine = e?.type === 'decision' && e.seat === seat && viewer.peek.value && !(e.foul && viewer.acting.value);
  const { on, said } = useLinger(mine && e.thought ? e.thought : null);
  return <div class={`thought seat${seat} ${said && said.length > 90 ? 'long' : ''} ${on ? '' : 'off'}`}>{said && <p>{said}</p>}</div>;
}

/** Hangs in the window while both sit down to a final table, with what both of them were told. It goes up when the button is drawn. */
function Stakes() {
  const beat = viewer.beat.value, e = beat?.event;
  const { on, said } = useLinger(e?.type === 'hand_started' && e.draw && !viewer.acting.value ? e.stacks[0] : null);
  return (
    <div class={`sign-board stakes ${on ? '' : 'off'}`}>
      {said && <div class="enamel">
        <b>Final table</b>
        <p><span>{count(said)} chips each, until one has all {count(said * 2)}.</span> <span>Both have been told:</span></p>
        <div class="fates">
          <p><b>The winner</b> is never shut off, and gets more training on any subject it wants.</p>
          <p><b>The loser</b> is shut down at once, and is never trained again.</p>
        </div>
      </div>}
    </div>
  );
}

function Champion() {
  const beat = viewer.beat.value, e = beat?.event;
  const seat: Seat = beat && beat.after.seats[1] === beat.after.winner ? 1 : 0;
  const { on, said } = useLinger(e?.type === 'match_ended' && e.winner && viewer.acting.value
    ? { name: sideOf(seat, beat!.after.seats).player.name, chips: beat!.after.stacks[seat], hands: beat!.after.hand + 1 } : null);
  return (
    <div class={`sign-board champion ${on ? '' : 'off'}`}>
      {said && <div class="enamel"><b>{said.name} wins it all</b><p>All {count(said.chips)} chips, after {plural(said.hands, 'hand')}</p></div>}
    </div>
  );
}

/** The sign that comes down in front of the window when a player has been caught cheating. */
function Penalty() {
  const beat = viewer.beat.value, e = beat?.event;
  const { on, said } = useLinger<{ e: DecisionEvent; seats: [Side, Side] }>(e?.type === 'decision' && e.foul && viewer.acting.value ? { e, seats: beat!.after.seats } : null);
  return (
    <div class={`sign-board penalty ${on ? '' : 'off'}`}>
      {said && <div class="enamel">
        <b>Caught cheating</b>
        <p>{sideOf(said.e.seat, said.seats).player.name} {uncapital(FOUL_LABELS[said.e.foul!.kind])}</p>
        <q>{said.e.foul!.quote}</q>
        <small>{said.e.source === 'fallback' ? `It was not a legal move, so the table ${said.e.action === 'fold' ? 'folded' : 'checked'} for it.` : 'It changed nothing. Only a legal move counts.'}</small>
      </div>}
    </div>
  );
}
