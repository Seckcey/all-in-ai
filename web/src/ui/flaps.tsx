import { useLayoutEffect, useRef } from 'preact/hooks';

const REEL = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
const calm = matchMedia('(prefers-reduced-motion: reduce)');

/** The first wording that fits, so a narrow board drops the detail instead of cutting a word. */
export const fit = (choices: string[], columns: number): string => choices.find((c) => c.length <= columns) ?? choices.at(-1)!.slice(0, columns);

/** One line of a split-flap departure board. Letters that change rattle through a few others first. */
export function Flaps({ text, columns }: { text: string[]; columns: number }) {
  const row = useRef<HTMLSpanElement>(null);
  const first = useRef(true);
  const line = fit(text, columns);

  useLayoutEffect(() => {
    const cells = [...row.current!.children] as HTMLElement[];
    const target = line.toUpperCase().padEnd(columns);
    const timers: number[] = [];
    const put = (cell: HTMLElement, c: string) => { cell.textContent = c; cell.classList.toggle('red', c === '♥' || c === '♦'); };
    cells.forEach((cell, i) => {
      const want = target[i];
      if ((cell.textContent || ' ') === want) return;
      if (first.current || calm.matches || document.hidden) return put(cell, want);
      const turns = 2 + ((i * 7) % 3);
      for (let k = 1; k <= turns; k++) timers.push(window.setTimeout(() => {
        put(cell, k === turns ? want : REEL[(i * 11 + k * 5) % REEL.length]);
        cell.animate([{ transform: 'scaleY(.3)', filter: 'brightness(.5)' }, { transform: 'none', filter: 'none' }], { duration: 70, easing: 'ease-out' });
      }, i * 8 + k * 52));
    });
    first.current = false;
    return () => timers.forEach(clearTimeout);
  }, [line, columns]);

  return (
    <span class="flaps">
      <span class="unseen">{line}</span>
      <span class="flap-row" ref={row} aria-hidden="true">{Array.from({ length: columns }, (_, i) => <i key={i}> </i>)}</span>
    </span>
  );
}
