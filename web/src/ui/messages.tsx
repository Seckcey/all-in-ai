import { useEffect, useState } from 'preact/hooks';
import { control, controller } from '../control.ts';
import { device, devices, loadDevices, lookAtDevice, onPhone, signOff, signUp } from '../messages.ts';
import { Choice } from './fields.tsx';

type Every = 'end' | 'all';
const EVERY = [['end', 'When all is over'], ['all', 'After every match']] as const;

/** Do something about the messages, and show what went wrong. */
function useAttempt(): [string, boolean, (work: () => Promise<unknown>) => void] {
  const [wrong, setWrong] = useState(''), [busy, setBusy] = useState(false);
  return [wrong, busy, (work) => { setWrong(''); setBusy(true); work().catch((error: unknown) => setWrong((error as Error).message)).finally(() => setBusy(false)); }];
}

/** On a phone, where nobody wants to type the controller key: six digits are enough to get messages there. */
export function MessagesHere() {
  const [code, setCode] = useState(''), [every, setEvery] = useState<Every>('end'), [wrong, busy, attempt] = useAttempt(), state = device.value;
  useEffect(() => { void lookAtDevice(); }, []);
  return (
    <form class="block" onSubmit={(e) => { e.preventDefault(); attempt(() => signUp(every === 'all', code).finally(() => setCode(''))); }}>
      <h3>Messages on this {onPhone ? 'phone' : 'device'}</h3>
      {state === 'on' ? <><p>This device gets messages about the evening, and when the table is stuck.</p><div class="row"><button type="button" disabled={busy} onClick={() => attempt(signOff)}>Stop the messages</button></div></>
        : state !== 'able' ? <Trouble /> : <>
          <p>Hear when an evening is over or the table is stuck, without keeping this page open. The code is on the PC that has the controls, under “Messages to your phone”.</p>
          <label class="field"><span>Code</span><input type="text" class="digits" inputMode="numeric" autocomplete="one-time-code" maxLength={7} placeholder="000 000" value={code} onInput={(e) => setCode(e.currentTarget.value)} /></label>
          <Choice label="Send a message" value={every} options={EVERY} onChange={setEvery} />
          <button type="submit" class="go solid" disabled={busy || code.replace(/\D/g, '').length !== 6}>{busy ? 'One moment…' : 'Send them here'}</button>
        </>}
      {wrong && <p class="alert" role="alert">{wrong}</p>}
    </form>
  );
}

function Trouble() {
  return <p>{
    device.value === 'homescreen' ? 'An iPhone only takes messages from sites on its Home Screen. Tap the Share button, then “Add to Home Screen”. Open All-in Ai from there and come back to this place.'
    : device.value === 'blocked' ? 'Messages from this site are blocked in this browser. Allow them in the site settings next to the address, then load the page again.'
    : 'This browser cannot show messages from websites. Chrome, Edge, Firefox and Safari can.'
  }</p>;
}

/** Where the controls are open: a code for the phone, and everything that is on the list. */
export function Messages() {
  const [code, setCode] = useState(''), [every, setEvery] = useState<Every>('end'), [wrong, busy, attempt] = useAttempt(), list = devices.value;
  useEffect(() => { void loadDevices().catch(() => {}); void lookAtDevice(); }, [controller.value.state]);
  // As long as a code is on the screen, somebody is about to use it.
  useEffect(() => {
    if (!code) return;
    const before = devices.peek().length, end = Date.now() + 10 * 60_000;
    const timer = setInterval(() => { void loadDevices().catch(() => {}); if (devices.peek().length > before || Date.now() > end) setCode(''); }, 4000);
    return () => clearInterval(timer);
  }, [code]);
  return (
    <section class="block">
      <h3>Messages to your phone</h3>
      <p>Get a message when everything has been played, or when the table is stuck and needs you.</p>
      {list.length > 0 && <ul class="queue">{list.map((d) => (
        <li key={d.id}><span><b>{d.label}</b>, {d.every ? 'after every match' : 'when all is over'}</span><button type="button" onClick={() => attempt(() => loadDevices('phones/remove', { id: d.id }))}>Remove</button></li>
      ))}</ul>}
      {code ? <div class="code">
        <b>{code.slice(0, 3)} {code.slice(3)}</b>
        <ol><li>Open <em>{location.host}</em> on your phone. On an iPhone, first add it to the Home Screen and open it from there.</li><li>Tap Controls, go to “Messages on this phone” and type in the code. It works once, for 10 minutes.</li></ol>
      </div> : <div class="row">
        <button type="button" class="solid" disabled={busy} onClick={() => attempt(async () => { setCode((await control<{ code: string }>('phones/code')).code); })}>{list.length ? 'Add another phone' : 'Show a code for my phone'}</button>
        {list.length > 0 && <button type="button" disabled={busy} onClick={() => attempt(() => loadDevices('phones/test'))}>Send a test</button>}
      </div>}
      {device.value === 'able' && !code && <details>
        <summary>On this {onPhone ? 'phone' : 'PC'} too</summary>
        <Choice label="Send a message" value={every} options={EVERY} onChange={setEvery} />
        <div class="row"><button type="button" disabled={busy} onClick={() => attempt(async () => { await signUp(every === 'all'); await loadDevices(); })}>Send them here</button></div>
      </details>}
      {wrong && <p class="alert" role="alert">{wrong}</p>}
    </section>
  );
}
