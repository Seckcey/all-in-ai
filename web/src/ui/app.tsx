import { useEffect } from 'preact/hooks';
import { setOf } from '../../../shared/ladder.ts';
import { gameName, type MatchSettings } from '../../../shared/protocol.ts';
import { toggleCommentator } from '../commentator.ts';
import { toggleSound, toggleVoices } from '../sound/sound.ts';
import { go, link, outdated, page, panel, status, viewer, type Page, type Panel } from '../state.ts';
import { blindsOf, legOf } from '../words.ts';
import { Band } from './band.tsx';
import { BenchmarkPage } from './benchmark.tsx';
import { ComparePage } from './compare.tsx';
import { Controls } from './controls.tsx';
import { FairMark, FairPlay, mixedUp } from './fair.tsx';
import { Chart, Lever, Log, Shield, Table } from './icons.tsx';
import { LadderPage } from './ladder.tsx';
import { LeaderboardPage } from './leaderboard.tsx';
import { HandLog } from './log.tsx';
import { QuestionSheet } from './question.tsx';
import { TemptationPage } from './temptation.tsx';
import { Tonight, TonightDoor } from './tonight.tsx';
import { CarriageWindow } from './window.tsx';

const toggle = (which: Panel) => () => { panel.value = panel.value === which ? null : which; };
export const local = (to: Page) => (e: MouseEvent) => {
  if (e.metaKey || e.ctrlKey) return;
  e.preventDefault();
  go(to);
};

/** What is being played. The longest name only fits on a phone without the word "battle", and a climb with another card set has a short name for next to the evening's badge. The name of a step makes way for the number of the question. */
function Playing({ settings }: { settings: MatchSettings }) {
  const [name, step] = gameName(settings).split(': '), [title, extras] = name.split(' battle'), { ladder } = settings, game = <>{title}{step && <span class="stepname">: {step}</span>}</>;
  if (ladder && setOf(ladder) > 1) return <span><span class="full">{game}</span><span class="brief">Card set {setOf(ladder)}, step {ladder.step}</span></span>;
  return <span>{game}{extras !== undefined && <><span class={settings.guess || settings.talk ? 'roomy' : ''}> battle</span>{extras}</>}</span>;
}

function Service() {
  const summary = viewer.summary.value;
  const table = viewer.table.value;
  const trouble = viewer.running.value ? status.value?.engine.trouble : null;
  return (
    <p class="service">
      <TonightDoor />
      {link.value === 'lost' && <span class="warned"><i class="lamp bad" />Reconnecting</span>}
      {trouble && link.value !== 'lost' && <span class="warned"><i class="lamp bad" />{trouble}</span>}
      {(viewer.report.value?.verdict === 'broken' || mixedUp.value === summary?.id) && summary && <button type="button" class="warned" onClick={() => { panel.value = 'fair'; }}><i class="lamp bad" />This match does not add up</button>}
      {outdated.value && link.value !== 'lost' && <button type="button" class="warned fresh" onClick={() => location.reload()}><i class="lamp ok" />Reload for the new version</button>}
      {viewer.failed.value && <span>{viewer.failed.value}</span>}
      {summary && <><b>Match {summary.number}</b><Playing settings={summary.settings} /></>}
      {summary && table.hand >= 0 && <span>{table.graded ? `Question ${table.hand + 1} of ${summary.settings.pairs}` : table.level ? `Hand ${table.hand + 1}, ${blindsOf(table.level)}` : <>Deal {table.deal + 1}<span class={table.tempting ? 'roomy' : 'outof'}> of {summary.settings.pairs}</span><span class="leg">, {legOf(table.leg, table.tempting)}</span></>}</span>}
    </p>
  );
}

function Doors() {
  return <>
    <a href="/" onClick={local('table')} aria-current={page.value === 'table' ? 'page' : undefined}><Table />Table</a>
    <a href="/leaderboard" onClick={local('leaderboard')} aria-current={page.value !== 'table' ? 'page' : undefined}><Chart />Benchmark</a>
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
        c: () => viewer.showCards(!viewer.peek.value), s: () => viewer.skipSwapped(!viewer.skip.value), h: toggle('log'), f: toggle('fair'), t: toggle('tonight'), m: toggleSound, v: toggleVoices, e: toggleCommentator,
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
    <div class={`car ${showing === 'table' ? '' : 'indoors'}`}>
      <header class="roof">
        <a class="wordmark" href="/" onClick={local('table')}><img src="/brand/all-in-ai-logo-horizontal-on-light.svg" alt="All-in Ai" width="626" height="138" /></a>
        {showing === 'table' && <Service />}
        <nav class="doors" aria-label="Main"><Doors /></nav>
      </header>
      {/* The table stays put behind the benchmark, so coming back to it is instant. */}
      <CarriageWindow />
      {showing === 'table' ? <Band /> : showing === 'leaderboard' ? <LeaderboardPage /> : showing === 'compare' ? <ComparePage /> : showing === 'ladder' ? <LadderPage /> : showing === 'temptation' ? <TemptationPage /> : <BenchmarkPage />}
      <nav class="tabbar" aria-label="Main"><Doors /></nav>
    </div>
    {panel.value === 'log' && <HandLog />}
    {panel.value === 'question' && <QuestionSheet />}
    {panel.value === 'fair' && <FairPlay />}
    {panel.value === 'controls' && <Controls />}
    {panel.value === 'tonight' && <Tonight />}
    </div>
  );
}
