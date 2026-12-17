import { render } from 'preact';
import { App } from './app';
import '@fontsource-variable/geist';
import '@fontsource-variable/geist-mono';
import './styles/base.css';
import './styles/shell.css';
import './styles/chat.css';
import './styles/forms.css';
import './styles/board.css';
import './styles/home.css';

render(<App />, document.getElementById('app')!);
