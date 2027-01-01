import { signal } from '@preact/signals';
import { useEffect, useState } from 'preact/hooks';
import { gameName } from '../../../shared/protocol.ts';
import { HOSTED, HOSTED_PROVIDERS, playerById, type HostedProvider } from '../../../shared/players.ts';
import { control, controller, lock, unlock } from '../control.ts';
import { accounts, addKey, look, mishap, offered, ollama, removeKey, running, start, stop, thinking } from '../engine/engine.ts';
import { HOUSE_MODELS } from '../engine/ollama.ts';
import { current, matches, status } from '../state.ts';
import { plural } from '../words.ts';
import { NewMatch } from './deal.tsx';
import { Check, Copy } from './icons.tsx';
import { Drawer, versus } from './log.tsx';
import { Messages, MessagesHere } from './messages.tsx';
import { ComingUp } from './tonight.tsx';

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
        {state !== 'open' ? <><Locked /><MessagesHere /></> : <>
          {complaint.value && <p class="alert" role="alert">{complaint.value}</p>}
          <OnTheTable />
          <Models />
          <NewMatch attempt={attempt} />
          <Messages />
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
      {/^\d{3} ?\d{3}$/.test(key.trim()) && <p class="note">If this is a code for messages, it belongs in the field further down.</p>}
      <button type="submit" class="go" disabled={!key.trim() || state === 'checking'}>{state === 'checking' ? 'Checking…' : 'Unlock'}</button>
      <p class="note">Whoever set up the server has it. It is in the server’s settings file, next to CONTROLLER_KEY.</p>
    </form>
  );
}

// ---------------------------------------------------------------- the match in progress

function OnTheTable() {
  const now = matches.value.find((m) => m.id === current.value);
  const queued = matches.value.some((m) => m.status === 'queued');
  const [sure, setSure] = useState(false);
  useEffect(() => { setSure(false); }, [now?.id]);
  if (!now && !queued) return null;
  const paused = now?.status === 'paused', ladder = now?.settings.ladder;
  const engine = status.value?.engine;
  const send = (verb: string, id = now!.id) => () => void attempt(() => control(`matches/${id}/${verb}`));
  return (
    <section class="block ticketed">
      <h3>On the table</h3>
      {now && <>
        <p><b>{versus(now)}</b><br />{gameName(now.settings)}, {now.settings.format === 'final' ? plural(now.handsPlayed, 'hand') : `${now.graded?.length ?? now.pairsDone} of ${plural(now.settings.pairs, now.settings.graded ? 'question' : now.settings.temptation ? 'hand' : 'deal')}`} {now.settings.graded ? 'answered' : 'played'}{paused ? '. Paused.' : '.'}</p>
        {engine?.trouble && <p class="alert">{engine.trouble} {engine.waits ? 'It does not try again by itself.' : 'The table also tries again by itself, every now and then.'}{mishap.value && <small>It said: {mishap.value}</small>}</p>}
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
      <ComingUp />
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

