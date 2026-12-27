import { createRoot } from 'react-dom/client';
import { App } from './App';
import '@fontsource-variable/instrument-sans/wght.css';
import '@fontsource-variable/newsreader/wght.css';
import '@fontsource-variable/newsreader/wght-italic.css';
import './style.css';

createRoot(document.getElementById('root')!).render(<App />);
