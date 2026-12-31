import { useEffect, useRef, useState } from 'preact/hooks';
import { explains, toggleCommentator } from '../commentator.ts';
import { canSpeak, held, sound, toggleSound, toggleVoices, voices } from '../sound/sound.ts';
import { viewer } from '../state.ts';
import { Loud, Mic, Mute, NoMic, NoVoice, Voice } from './icons.tsx';

/** In the corner of the window: sound on and off, next to it the commentator, and the voices wherever somebody has something to say. */
export function SoundSwitch({ ready }: { ready: boolean }) {
  const on = sound.value && !held.value, speaks = voices.value, dumb = canSpeak.value === false, told = explains.value;
  const { format, talk } = viewer.summary.value?.settings ?? {}, thoughts = format === 'final' || !!talk;
  // Pressing a button gets an answer in words, because the pictures alone are easy to misread.
  const [news, setNews] = useState(''), before = useRef({ on, speaks, told });
  useEffect(() => {
    const was = before.current;
    before.current = { on, speaks, told };
    if (was.on === on && was.speaks === speaks && was.told === told) return;
    setNews(was.on !== on ? (on ? 'Sound on' : 'Sound off') : was.told !== told ? (told ? 'Commentator on' : 'Commentator off') : !speaks ? 'Voices off' : dumb ? 'No voice on this device' : 'Voices on');
    const over = setTimeout(() => setNews(''), 2200);
    return () => clearTimeout(over);
  }, [on, speaks, told]);
  const who = thoughts ? told ? 'the players and the commentator' : 'the players' : 'the commentator';
  return (
    <div class={`ears ${ready ? '' : 'off'}`}>
      <span class={`heard ${news ? '' : 'off'}`} role="status">{news}</span>
      <div class="tellers">
        {on && (thoughts || told) && <button type="button" onClick={toggleVoices} aria-pressed={speaks && !dumb} aria-label={`Let ${who} speak`} title={dumb ? 'This device has no voice of its own that speaks English' : `${speaks ? 'Turn the voices off' : `Hear ${who}`} (V)`}>{speaks && !dumb ? <Voice /> : <NoVoice />}</button>}
        <button type="button" onClick={toggleCommentator} aria-pressed={told} aria-label="Commentator" title={`${told ? 'Turn the commentator off' : 'Let a commentator explain every hand'} (E)`}>{told ? <Mic /> : <NoMic />}</button>
      </div>
      <button type="button" class={on ? '' : 'asks'} onClick={toggleSound} aria-pressed={on} aria-label="Sound" title={`${on ? 'Turn the sound off' : 'Turn the sound on'} (M)`}>{on ? <Loud /> : <Mute />}{!on && !news && <span>Sound</span>}</button>
    </div>
  );
}
