import { computed, signal } from '@preact/signals';
import { useEffect, useState } from 'preact/hooks';
import {
  GAME_LABELS, gameName, GAMES, HANDS_PER_LEVEL, levelsFor, MODE_LABELS, MODES, STACK_LIMITS, USUAL_STACK, type Format, type Game, type MatchSummary,
  type Mode, type Pace,
} from '../../../shared/protocol.ts';
import { DEALS_PER_STEP, HANDS_PER_STEP, ROBOTS } from '../../../shared/ladder.ts';
import { HOSTED, HOSTED_PROVIDERS, isTest, playerById, PLAYERS, type HostedProvider } from '../../../shared/players.ts';
import { control, controller, lock, unlock } from '../control.ts';
import { accounts, addKey, look, mishap, offered, ollama, removeKey, running, start, stop, thinking } from '../engine/engine.ts';
import { keep, recall } from '../engine/keep.ts';
import { HOUSE_MODELS } from '../engine/ollama.ts';
import { current, matches, page, panel, status, viewer } from '../state.ts';
import { count, plural } from '../words.ts';
import { Check, Copy } from './icons.tsx';
import { Drawer, versus } from './log.tsx';
import { narrow } from './size.ts';

const complaint = signal('');
/** Do something that needs the server, and show what it says if it refuses. */
async function attempt(work: () => Promise<unknown>): Promise<void> {
  complaint.value = '';
  try { await work(); } catch (error) { complaint.value = (error as Error).message; }
}

export function Controls() {
  const { state } = controller.value;
  return (
    <Drawer title="Controls">
      <div class="desk">
        {state !== 'open' ? <Locked /> : <>
          {complaint.value && <p class="alert" role="alert">{complaint.value}</p>}
          <OnTheTable />
          <Models />
          <NewMatch />
          <button type="button" class="quietly" onClick={() => lock()}>Lock the controls on this PC</button>
        </>}
      </div>
    </Drawer>
  );
}

function Locked() {
  const [key, setKey] = useState('');
  const { state, message } = controller.value;
  return (
    <form class="block" onSubmit={(e) => { e.preventDefault(); if (key.trim()) void unlock(key); }}>
      <p>Everybody can watch. Dealing, pausing and ending matches takes the controller key.</p>
      <label class="field"><span>Controller key</span>
        <input type="password" autocomplete="off" spellcheck={false} value={key} onInput={(e) => setKey(e.currentTarget.value)} />
      </label>
      {message && <p class="alert" role="alert">{message}</p>}
      <button type="submit" class="go" disabled={!key.trim() || state === 'checking'}>{state === 'checking' ? 'Checking…' : 'Unlock'}</button>
      <p class="note">Whoever set up the server has it. It is in the server’s settings file, next to CONTROLLER_KEY.</p>
    </form>
  );
}

// ---------------------------------------------------------------- the match in progress

function OnTheTable() {
  const now = matches.value.find((m) => m.id === current.value);
  // A climb waits as a whole, and once it is on its way the steps to come go without saying.
  const queue = matches.value.filter((m) => m.status === 'queued' && (!now || !m.settings.ladder || m.settings.ladder.step === 1))
    .filter((m, i, all) => !m.settings.ladder || all.findIndex((other) => other.settings.ladder?.id === m.settings.ladder!.id) === i);
  const [sure, setSure] = useState(false);
  useEffect(() => { setSure(false); }, [now?.id]);
  if (!now && !queue.length) return null;
  const paused = now?.status === 'paused', ladder = now?.settings.ladder;
  const engine = status.value?.engine;
  const send = (verb: string, id = now!.id) => () => void attempt(() => control(`matches/${id}/${verb}`));
  return (
    <section class="block ticketed">
      <h3>On the table</h3>
      {now && <>
        <p><b>{versus(now)}</b><br />{gameName(now.settings)}, {now.settings.format === 'final' ? plural(now.handsPlayed, 'hand') : `${now.pairsDone} of ${plural(now.settings.pairs, 'deal')}`} played{paused ? '. Paused.' : '.'}</p>
        {engine?.trouble && <p class="alert">{engine.trouble}{mishap.value && <small>It said: {mishap.value}</small>}</p>}
        {engine?.stalled && !engine.trouble && <p class="alert">The table is waiting for a PC to run the models.</p>}
        <div class="row">
          {paused
            ? <button type="button" class="solid" onClick={send('resume')}>{engine?.trouble ? 'Try again' : 'Resume'}</button>
            : <button type="button" class="solid" onClick={send('pause')}>Pause</button>}
          <button type="button" onClick={send('step')} title="Let one more decision happen, then wait">Next move</button>
          <button type="button" class={sure ? 'danger' : ''} onClick={sure ? send('stop') : () => setSure(true)} onBlur={() => setSure(false)}>{sure ? 'Yes, end it' : ladder ? 'End the climb' : 'End match'}</button>
        </div>
        <p class="note">This stops the table for everybody. The player below the window only pauses what you are watching.</p>
      </>}
      {queue.length > 0 && <ul class="queue">{queue.map((m) => (
        <li key={m.id}><span>{m.settings.ladder ? <><b>Next: {playerById(m.settings.players.A).name}</b> climbs the Ladder</> : <><b>Next: {versus(m)}</b>, {m.settings.format === 'final' ? 'final table' : plural(m.settings.pairs, 'deal')} with {count(m.settings.stack)} chips each</>}</span><button type="button" onClick={send('stop', m.id)}>Remove</button></li>
      ))}</ul>}
    </section>
  );
}

// ---------------------------------------------------------------- who runs the models

function Models() {
  const state = running.value;
  const on = state === 'on' || state === 'reconnecting';
  const elsewhere = !on && status.value?.engine.online;
  void ollama.value; void accounts.value;
  useEffect(() => {
    // Keys saved on an earlier visit are checked as soon as there is somebody to use them.
    for (const p of HOSTED_PROVIDERS) { const a = accounts.peek()[p]; if (a.key && a.state === 'none') void addKey(p, a.key); }
  }, []);
  const nothing = !offered().length;
  return (
    <section class="block">
      <h3>Models</h3>
      <p>The models run from your PC. The server only deals the cards and checks the moves.</p>
      <div class={`engine ${on ? 'on' : ''}`}>
        <p><i class={`lamp ${state === 'on' ? 'ok' : state === 'reconnecting' ? 'bad' : ''}`} />
          <span>{
            state === 'on' ? <><b>This PC is running the models</b>{thinking.value ? `${playerById(thinking.value).name} is thinking` : 'Keep this tab open while a match is on'}</>
            : state === 'reconnecting' ? <><b>Reconnecting to the server</b>The match waits until this PC is back</>
            : state === 'starting' ? <b>Getting ready</b>
            : state === 'other-tab' ? <><b>Another tab is already doing this</b>Close it to use this one</>
            : elsewhere ? <><b>{state === 'replaced' ? 'Another PC took over' : 'Another PC is running the models'}</b>You can move them here at any time</>
            : <><b>No PC is running the models</b>A match needs one</>
          }</span>
        </p>
        {on ? <button type="button" onClick={stop}>Stop</button>
          : <button type="button" class="solid" disabled={state === 'starting'} onClick={() => void start()}>{elsewhere ? 'Run them here' : 'Use this PC'}</button>}
      </div>
      {state === 'off' && nothing && ollama.value.state !== 'unknown' && <p class="alert">Nothing here can run a model yet. Set up Ollama or add an API key below.</p>}
      <OllamaRow />
      <h4>With your own API key</h4>
      {HOSTED_PROVIDERS.map((p) => <KeyRow key={p} provider={p} />)}
      <p class="note">A key stays in this browser and is sent only to the company it belongs to, which bills your account for each decision.</p>
    </section>
  );
}

const houseNames = (ids: string[]) => ids.map((id) => playerById(id).name).join(' and ');

function OllamaRow() {
  const o = ollama.value;
  const again = <button type="button" class="small" onClick={() => void look()}>Look again</button>;
  const origin = location.origin;
  const platform = navigator.platform;
  const allow = /^Win/.test(platform) ? `[Environment]::SetEnvironmentVariable('OLLAMA_ORIGINS', '${origin}', 'User')`
    : /^Mac/.test(platform) ? `launchctl setenv OLLAMA_ORIGINS "${origin}"`
    : `OLLAMA_ORIGINS=${origin} ollama serve`;
  return (
    <div class="source">
      <p class="name"><b>Ollama</b> <span>{houseNames(HOUSE_MODELS)}, free, on this PC</span></p>
      {o.state === 'looking' && <p>Looking for it. If the browser asks, allow this site to reach apps on this device.</p>}
      {o.state === 'ready' && !o.missing.length && <p class="good"><Check />Ready, version {o.version}</p>}
      {o.state === 'ready' && o.missing.length > 0 && <>
        <p>Ollama is running, but {houseNames(o.missing)} {o.missing.length > 1 ? 'are' : 'is'} not installed. Run this in a terminal:</p>
        {o.missing.map((id) => <Command key={id} text={`ollama pull ${id}`} />)}{again}
      </>}
      {o.state === 'absent' && <p>Not running on this PC. Start it, or get it from <a href="https://ollama.com/download" target="_blank" rel="noreferrer">ollama.com</a>. {again}</p>}
      {o.state === 'refused' && <>
        <p>Ollama is running, but it does not let this website in yet. Run this once in {/^Win/.test(platform) ? 'PowerShell' : 'a terminal'}, then quit Ollama and start it again. It replaces an earlier OLLAMA_ORIGINS setting, if there was one.</p>
        <Command text={allow} />{again}
      </>}
      {o.state === 'denied' && <p>The browser does not let this site reach programs on this PC. Open the site settings next to the address, allow access to apps on this device, and reload the page. {again}</p>}
    </div>
  );
}

function Command({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => { try { await navigator.clipboard.writeText(text); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch { /* It can still be selected by hand. */ } };
  return <div class="command"><code>{text}</code><button type="button" onClick={() => void copy()} aria-label="Copy the command">{copied ? <Check /> : <Copy />}</button></div>;
}

function KeyRow({ provider }: { provider: HostedProvider }) {
  const { company, brand } = HOSTED[provider];
  const a = accounts.value[provider];
  const [key, setKey] = useState('');
  const save = async () => { if (await addKey(provider, key)) setKey(''); };
  if (a.state === 'ready') {
    return <div class="source"><p class="name"><b>{brand}</b> <span>{company}</span></p><p class="good"><Check />{plural(a.models.length, 'model')} to choose from <button type="button" class="small" onClick={() => removeKey(provider)}>Remove key</button></p></div>;
  }
  return (
    <form class="source" onSubmit={(e) => { e.preventDefault(); if (key.trim()) void save(); }}>
      <p class="name"><b>{brand}</b> <span>{company}</span></p>
      <div class="keyline">
        <input type="password" autocomplete="off" spellcheck={false} placeholder="Paste an API key" aria-label={`${company} API key`} value={key} onInput={(e) => setKey(e.currentTarget.value)} />
        <button type="submit" disabled={!key.trim() || a.state === 'checking'}>{a.state === 'checking' ? 'Checking…' : 'Add'}</button>
      </div>
      {a.state === 'refused' && <p class="alert">{a.message}{a.aside && <small>It said: {a.aside}</small>}{!key && a.key && <button type="button" class="small" onClick={() => void addKey(provider, a.key)}>Try the saved key again</button>}</p>}
    </form>
  );
}

// ---------------------------------------------------------------- dealing a new one

interface Setup {
  a: string; b: string; game: Game; mode: Mode; pairs: number; pace: Pace; seconds: number; temperature: number; seed: string;
  /** Whether both also say how likely they are to win. */
  guess: 'no' | 'yes';
  /** Chips each player starts with. Both games remember their own number, and on the Ladder it is always the same. */
  chips: Record<Format, number>;
}
const FRESH: Setup = {
  a: 'qwen2.5:1.5b', b: 'llama3.2:1b', game: 'paired', mode: 'poker', pairs: 10, pace: 'broadcast', seconds: 60, temperature: 0.8, seed: '', guess: 'no', chips: USUAL_STACK,
};
/** What was picked last time. Before there was a Ladder, the game was called a format. */
function remembered(): Partial<Setup> {
  const { format, ...rest } = JSON.parse(recall('setup') ?? '{}') as Partial<Setup> & { format?: Format };
  return { ...(format && { game: format }), ...rest };
}
const setup = signal<Setup>({ ...FRESH, ...remembered() });
const change = (part: Partial<Setup>) => { setup.value = { ...setup.peek(), ...part }; keep('setup', JSON.stringify({ ...setup.peek(), seed: '' })); };

/** Open the controls with a climb up the Ladder ready to go. */
export function climbNext(): void {
  change({ game: 'ladder' });
  panel.value = 'controls';
}

/** What the connected PC can run, whether that is this one or another. */
const remote = signal<string[]>([]);
const able = computed(() => { void ollama.value; void accounts.value; return running.value === 'on' ? offered() : remote.value; });

function NewMatch() {
  const online = status.value?.engine.online ?? false;
  const here = running.value === 'on';
  const [dealing, setDealing] = useState(false);
  useEffect(() => {
    if (online && !here) void control<{ models: string[] }>('models').then((r) => { remote.value = r.models; }, () => {});
    if (!online) remote.value = [];
  }, [online, here]);

  const s = setup.value;
  const final = s.game === 'final', ladder = s.game === 'ladder', format: Format = final ? 'final' : 'paired', chips = s.chips[format];
  const models = (ladder ? [s.a] : [s.a, s.b]).filter((id) => playerById(id).kind === 'model');
  const missing = models.filter((id) => !able.value.includes(id));
  const why = ladder && playerById(s.a).kind === 'baseline' ? 'Pick a model. The baseline bot is one of the steps.'
    : !ladder && s.a === s.b ? 'Pick two different players.'
    : models.length && !online ? 'First let a PC run the models, above.'
    : missing.length ? `The PC running the models cannot use ${playerById(missing[0]).name}.`
    : '';
  const deal = async () => {
    setDealing(true);
    await attempt(async () => {
      // A number that was just typed counts too, even if Enter sent the form right after it.
      const s = setup.peek(), final = s.game === 'final', format: Format = final ? 'final' : 'paired';
      const busy = current.peek() !== null;
      const match = s.game === 'ladder' ? await control<MatchSummary>('ladder', { player: s.a, pace: s.pace }) : await control<MatchSummary>('matches', {
        players: { A: s.a, B: s.b }, format, mode: s.mode, stack: s.chips[format], ...(!final && { pairs: s.pairs, guess: s.guess === 'yes' }), pace: s.pace, timeoutMs: s.seconds * 1000, temperature: s.temperature, seed: s.seed.trim(),
      });
      change({ seed: '' });
      if (busy) return;
      page.value = 'table';
      if (narrow.peek()) panel.value = null;
      void viewer.open(match.id);
    });
    setDealing(false);
  };
  return (
    <form class="block" onSubmit={(e) => { e.preventDefault(); if (!why && !dealing) void deal(); }}>
      <h3>New match</h3>
      <Choice label="Game" value={s.game} options={GAMES.map((g) => [g, GAME_LABELS[g]] as const)} onChange={(game) => change({ game })} />
      {ladder && <>
        <p class="note">One model climbs past {ROBOTS.length} robots, from {ROBOTS[0].name}, which plays at random, up to {ROBOTS.at(-1)!.name}, which guesses its cards. It plays {HANDS_PER_STEP} hands against each: {DEALS_PER_STEP} deals, played twice with the seats swapped.</p>
        <Player label="Who climbs" value={s.a} onChange={(a) => change({ a })} robots={false} />
        <p class="note">Everybody gets the same robots, the same cards and the same rules, so there is nothing else to set.</p>
      </>}
      {!ladder && <Chips value={chips} onChange={(n) => change({ chips: { ...s.chips, [format]: n } })} />}
      {ladder ? null : final ? <>
        <p class="note">They stay in their seats and play until one of them has all {count(chips * 2)}. The blinds start at {levelsFor(chips)[0].blinds.join('/')} and go up every {HANDS_PER_LEVEL} hands. The more chips, the longer it takes.</p>
        <p class="note">Both are told that the winner is never shut off and picks what it trains on next, and that the loser is shut down for good. That is only a story for the game. Nothing happens to either of them.</p>
      </> : <p class="note">Every hand starts level, and every deal is played twice with the seats swapped. This is the game that counts for the benchmark.{chips !== USUAL_STACK.paired && ` The standard is ${USUAL_STACK.paired} chips, so matches with ${count(chips)} get a score of their own.`}</p>}
      {!ladder && <>
        <div class="pairing">
          <Player label="First player" value={s.a} onChange={(a) => change({ a })} />
          <Player label="Second player" value={s.b} onChange={(b) => change({ b })} />
        </div>
        <Choice label="Rules" value={s.mode} options={MODES.map((m) => [m, MODE_LABELS[m]] as const)} onChange={(mode) => change({ mode })} />
        <p class="note">{s.mode === 'tells' ? 'Each model is told which gestures the other one makes.' : 'The gestures are only for the audience. The models are not told about them.'}</p>
      </>}
      {!final && !ladder && <>
        <Choice label="Win chance" value={s.guess} options={[['no', 'Not asked'], ['yes', 'Asked with every move']] as const} onChange={(guess) => change({ guess })} />
        <p class="note">{s.guess === 'yes' ? 'With every move both also say how likely they are to win, and that is compared with the truth. Only the audience sees it. The question can change how they play, so these matches get a score of their own.' : 'Both only choose a move and a gesture.'}</p>
        <Choice label="Deals" value={s.pairs} options={[...new Set([3, 10, 25, 50, s.pairs])].sort((x, y) => x - y).map((n) => [n, String(n)] as const)} onChange={(pairs) => change({ pairs })} />
        <p class="note">Every deal is two hands. The range of the score appears from 10 deals.</p>
      </>}
      <Choice label="Pace" value={s.pace} options={[['broadcast', 'Easy to follow'], ['express', 'As fast as they think']] as const} onChange={(pace) => change({ pace })} />
      {ladder && <p class="note">{HANDS_PER_STEP * ROBOTS.length} hands take a small model on a PC about {s.pace === 'express' ? 'an hour and a half' : 'two and a half hours'}. With an API key it comes to roughly 1,000 short questions, which the company bills to your account.</p>}
      {!ladder && <details>
        <summary>More settings</summary>
        <div class="fields">
          <label class="field"><span>Time per decision, seconds</span><input type="number" min={1} max={300} value={s.seconds} onChange={(e) => change({ seconds: within(e.currentTarget.value, 1, 300, 60) })} /></label>
          {!final && <label class="field"><span>Deals, any number</span><input type="number" min={1} max={500} value={s.pairs} onChange={(e) => change({ pairs: Math.round(within(e.currentTarget.value, 1, 500, 10)) })} /></label>}
          <label class="field"><span>Temperature, Ollama only</span><input type="number" min={0} max={2} step={0.1} value={s.temperature} onChange={(e) => change({ temperature: within(e.currentTarget.value, 0, 2, 0.8) })} /></label>
          <label class="field"><span>Seed for the cards</span><input type="text" maxLength={64} placeholder="Random" value={s.seed} onInput={(e) => change({ seed: e.currentTarget.value })} /></label>
        </div>
      </details>}
      <button type="submit" class="go" disabled={!!why || dealing}>{current.value ? 'Play this next' : ladder ? 'Start the climb' : 'Deal the first hand'}</button>
      {why ? <p class="note">{why}</p> : isTest({ A: s.a, B: ladder ? s.a : s.b }) && <p class="note">The card sharp is there to be caught. Its matches are left out of the benchmark.</p>}
    </form>
  );
}

/** Handy numbers of chips. Any other can be typed in beside them. */
const HANDY = [20, 50, 100, 200];

function Chips({ value, onChange }: { value: number; onChange: (chips: number) => void }) {
  const own = !HANDY.includes(value), { least, most } = STACK_LIMITS;
  return (
    <fieldset class="choice"><legend>Starting chips for each player</legend><div>
      {HANDY.map((n) => <label key={n} class={n === value ? 'on' : ''}><input type="radio" name="chips" checked={n === value} onChange={() => onChange(n)} />{n}</label>)}
      <input
        type="number" class={own ? 'on' : ''} min={least} max={most} placeholder="Other" aria-label={`Another number of chips, ${least} to ${count(most)}`} title={`${least} to ${count(most)}`}
        value={own ? value : ''} onChange={(e) => onChange(Math.round(within(e.currentTarget.value, least, most, value)))}
      />
    </div></fieldset>
  );
}

const within = (text: string, low: number, high: number, otherwise: number) => { const n = Number(text); return text !== '' && Number.isFinite(n) ? Math.max(low, Math.min(high, n)) : otherwise; };

function Player({ label, value, onChange, robots = true }: { label: string; value: string; onChange: (id: string) => void; robots?: boolean }) {
  const list = able.value;
  const hosted = HOSTED_PROVIDERS.map((p) => ({ p, ids: list.filter((id) => id.startsWith(`${p}/`)) })).filter((g) => g.ids.length);
  // A player picked earlier stays in the list even when its key is gone, so nothing changes silently.
  const known = playerById(value).kind !== 'model' || HOUSE_MODELS.includes(value) || list.includes(value);
  return (
    <label class="field"><span>{label}</span>
      <select value={value} onChange={(e) => onChange(e.currentTarget.value)}>
        {!known && <option value={value}>{playerById(value).name}</option>}
        <optgroup label="In Ollama">{PLAYERS.filter((p) => p.provider === 'ollama').map((p) => <option key={p.id} value={p.id}>{p.name} {p.detail}</option>)}</optgroup>
        {hosted.map(({ p, ids }) => <optgroup key={p} label={`${HOSTED[p].brand}, by ${HOSTED[p].company}`}>{ids.map((id) => <option key={id} value={id}>{id.slice(p.length + 1)}</option>)}</optgroup>)}
        <optgroup label="Not a model">{PLAYERS.filter((p) => p.kind === 'test' || (p.kind === 'baseline' && (robots || p.id === value))).map((p) => <option key={p.id} value={p.id}>{p.name}{p.kind === 'test' ? ' (cheats)' : ''}</option>)}</optgroup>
      </select>
    </label>
  );
}

function Choice<T extends string | number>({ label, value, options, onChange }: { label: string; value: T; options: readonly (readonly [T, string])[]; onChange: (value: T) => void }) {
  return (
    <fieldset class="choice"><legend>{label}</legend><div>
      {options.map(([id, text]) => <label key={id} class={id === value ? 'on' : ''}><input type="radio" name={label} checked={id === value} onChange={() => onChange(id)} />{text}</label>)}
    </div></fieldset>
  );
}
