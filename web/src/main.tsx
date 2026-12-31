import '@fontsource-variable/archivo/wdth.css';
import '@fontsource-variable/besley/wght.css';
import './ui/styles.css';
import { render } from 'preact';
import { unlockAgain } from './control.ts';
import { resume } from './engine/engine.ts';
import { followMessages } from './messages.ts';
import { connect, openFromAddress } from './state.ts';
import { App } from './ui/app.tsx';

openFromAddress();
addEventListener('popstate', openFromAddress);
followMessages(openFromAddress);
connect();
render(<App />, document.getElementById('app')!);
void unlockAgain().then(resume);
