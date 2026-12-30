import { useEffect } from 'preact/hooks';
import { gameName } from '../../../shared/protocol.ts';
import { go, link, outdated, page, panel, status, viewer, type Panel } from '../state.ts';
import { blindsOf, LEGS } from '../words.ts';
import { Band } from './band.tsx';
import { BenchmarkPage } from './benchmark.tsx';
import { Controls } from './controls.tsx';
import { FairMark, FairPlay } from './fair.tsx';
import { Chart, Lever, Log, Shield, Table } from './icons.tsx';
import { HandLog } from './log.tsx';
import { CarriageWindow } from './window.tsx';

const toggle = (which: Panel) => () => { panel.value = panel.value === which ? null : which; };
const local = (to: 'table' | 'benchmark') => (e: MouseEvent) => {
  if (e.metaKey || e.ctrlKey) return;
  e.preventDefault();
  go(to);
};

function Service() {
  const summary = viewer.summary.value;
  const table = viewer.table.value;
  const trouble = viewer.running.value ? status.value?.engine.trouble : null;
  return (
    <p class="service">
      {link.value === 'lost' && <span class="warned"><i class="lamp bad" />Reconnecting</span>}
      {trouble && link.value !== 'lost' && <span class="warned"><i class="lamp bad" />{trouble}</span>}
      {viewer.report.value?.verdict === 'broken' && <button type="button" class="warned" onClick={() => { panel.value = 'fair'; }}><i class="lamp bad" />This match does not add up</button>}
      {outdated.value && link.value !== 'lost' && <button type="button" class="warned fresh" onClick={() => location.reload()}><i class="lamp ok" />Reload for the new version</button>}
      {viewer.failed.value && <span>{viewer.failed.value}</span>}
      {summary && <><b>Match {summary.number}</b><span>{gameName(summary.settings)}</span></>}
      {summary && table.hand >= 0 && <span>{table.level ? `Hand ${table.hand + 1}, ${blindsOf(table.level)}` : `Deal ${table.deal + 1} of ${summary.settings.pairs}, ${LEGS[table.leg]}`}</span>}
    </p>
  );
}

function Doors() {
  return <>
    <a href="/" onClick={local('table')} aria-current={page.value === 'table' ? 'page' : undefined}><Table />Table</a>
    <a href="/benchmark" onClick={local('benchmark')} aria-current={page.value === 'benchmark' ? 'page' : undefined}><Chart />Benchmark</a>
    <button type="button" onClick={toggle('log')} aria-expanded={panel.value === 'log'}><Log />Hand log</button>
    <button type="button" class="fairdoor" onClick={toggle('fair')} aria-expanded={panel.value === 'fair'}><Shield />Fair play<FairMark /></button>
    <button type="button" onClick={toggle('controls')} aria-expanded={panel.value === 'controls'}><Lever />Controls</button>
  </>;
}

export function App() {
  useEffect(() => {
    const keys = (e: KeyboardEvent) => {
      const at = e.target as HTMLElement;
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      // In a list, Escape only puts the list away.
      if (e.key === 'Escape' && panel.value && !at.closest('select')) { panel.value = null; return; }
      if (at.closest('input, select, textarea, [contenteditable]')) return;
      if (page.value !== 'table') return;
      const act: Record<string, () => void> = {
        ' ': () => viewer.toggle(), ArrowRight: () => viewer.step(1), ArrowLeft: () => viewer.step(-1), l: () => viewer.goLive(),
        c: () => viewer.showCards(!viewer.peek.value), h: toggle('log'), f: toggle('fair'),
      };
      const run = act[e.key.length === 1 ? e.key.toLowerCase() : e.key];
      if (!run || (e.key === ' ' && at.closest('button, a'))) return;
      e.preventDefault();
      run();
    };
    addEventListener('keydown', keys);
    return () => removeEventListener('keydown', keys);
  }, []);

  const showing = page.value;
  return (
    <div class="page">
    <div class={`car ${showing}`}>
      <header class="roof">
        <a class="wordmark" href="/" onClick={local('table')}>Model Poker</a>
        {showing === 'table' && <Service />}
        <nav class="doors" aria-label="Main"><Doors /></nav>
      </header>
      {/* The table stays put behind the benchmark, so coming back to it is instant. */}
      <CarriageWindow />
      {showing === 'table' ? <Band /> : <BenchmarkPage />}
      <nav class="tabbar" aria-label="Main"><Doors /></nav>
    </div>
    {panel.value === 'log' && <HandLog />}
    {panel.value === 'fair' && <FairPlay />}
    {panel.value === 'controls' && <Controls />}
    </div>
  );
}
