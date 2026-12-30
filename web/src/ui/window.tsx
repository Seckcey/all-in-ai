import { useEffect, useRef, useState } from 'preact/hooks';
import type { Anchor, Stage } from '../stage/stage.ts';
import { playerById } from '../../../shared/players.ts';
import { FOUL_LABELS, type Character, type Side } from '../../../shared/protocol.ts';
import type { DecisionEvent } from '../replay/timeline.ts';
import { page, sideOf, viewer } from '../state.ts';
import { seen } from './band.tsx';
import { PHONE } from './size.ts';

const REST: Record<Side, Character> = { A: 'quail', B: 'llama' };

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
        el.style.transform = `translate(-50%, 0) translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
      }
    };
    const size = new ResizeObserver(() => {
      const box = frame.current?.getBoundingClientRect();
      if (stage && box) { stage.resize(box.width, box.height); place(); }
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
        const [{ Stage }] = await Promise.all([
          import('../stage/stage.ts'), document.fonts.load('800 40px "Besley Variable"'), document.fonts.load('600 20px "Archivo Variable"'),
        ]);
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
    <span class={`tag ${name} ${value > 0 && started ? '' : 'off'}`} ref={(el) => { tags.current[name] = el; }}>{label} <b>{value}</b></span>
  );
  return (
    <div class="window">
      <div class="glass" ref={frame}>
        <canvas ref={canvas} class={up ? '' : 'waiting'} role="img" aria-label="Two characters playing poker at a table in the dining car" />
        <div class={`tags ${up ? '' : 'waiting'}`} aria-hidden="true">
          {tag('bet0', 'Bet', table.bets[0])}
          {tag('pot', 'Pot', table.pot + table.bets[0] + table.bets[1])}
          {tag('bet1', 'Bet', table.bets[1])}
          <Penalty place={(el) => { tags.current.window = el; }} />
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

/** The sign that comes down in front of the window when a player has been caught cheating. */
function Penalty({ place }: { place: (el: HTMLElement | null) => void }) {
  const beat = viewer.beat.value, e = beat?.event;
  const caught = e?.type === 'decision' && e.foul && viewer.acting.value ? { e, seats: beat!.after.seats } : null;
  // The words stay on the sign while it goes back up.
  const shown = useRef<{ e: DecisionEvent; seats: [Side, Side] } | null>(null);
  if (caught) shown.current = caught;
  const said = shown.current;
  return (
    <div class={`penalty ${caught ? '' : 'off'}`} ref={place}>
      {said && <div class="enamel">
        <b>Caught cheating</b>
        <p>{sideOf(said.e.seat, said.seats).player.name} {FOUL_LABELS[said.e.foul!.kind][0].toLowerCase() + FOUL_LABELS[said.e.foul!.kind].slice(1)}</p>
        <q>{said.e.foul!.quote}</q>
        <small>{said.e.source === 'fallback' ? `It was not a legal move, so the table ${said.e.action === 'fold' ? 'folded' : 'checked'} for it.` : 'It changed nothing. Only a legal move counts.'}</small>
      </div>}
    </div>
  );
}
