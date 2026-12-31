import { useEffect, useRef, useState } from 'preact/hooks';
import { canSpeak, held, sound, toggleSound, toggleVoices, voices } from '../sound/sound.ts';
import { viewer } from '../state.ts';
import { Loud, Mute, NoVoice, Voice } from './icons.tsx';

/** In the corner of the window: sound on and off, and next to it the voices, in matches where the players say what they think. */
export function SoundSwitch({ ready }: { ready: boolean }) {
  const on = sound.value && !held.value, speaks = voices.value, dumb = canSpeak.value === false;
  const thoughts = viewer.summary.value?.settings.format === 'final';
  // Pressing a button gets an answer in words, because the pictures alone are easy to misread.
  const [news, setNews] = useState(''), before = useRef({ on, speaks });
  useEffect(() => {
    const was = before.current;
    before.current = { on, speaks };
    if (was.on === on && was.speaks === speaks) return;
    setNews(was.on !== on ? (on ? 'Sound on' : 'Sound off') : !speaks ? 'Voices off' : dumb ? 'No voice on this device' : 'Voices on');
    const over = setTimeout(() => setNews(''), 2200);
    return () => clearTimeout(over);
  }, [on, speaks]);
  return (
    <div class={`ears ${ready ? '' : 'off'}`}>
      <span class={`heard ${news ? '' : 'off'}`} role="status">{news}</span>
      {on && thoughts && <button type="button" onClick={toggleVoices} aria-pressed={speaks && !dumb} aria-label="Let the players speak" title={dumb ? 'This device has no voice of its own that speaks English' : `${speaks ? 'Turn the voices off' : 'Let the players say what they think'} (V)`}>{speaks && !dumb ? <Voice /> : <NoVoice />}</button>}
      <button type="button" class={on ? '' : 'asks'} onClick={toggleSound} aria-pressed={on} aria-label="Sound" title={`${on ? 'Turn the sound off' : 'Turn the sound on'} (M)`}>{on ? <Loud /> : <Mute />}{!on && !news && <span>Sound</span>}</button>
    </div>
  );
}
