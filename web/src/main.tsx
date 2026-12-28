import '@fontsource-variable/inter';
import '@fontsource-variable/lora';
import '@fontsource/spline-sans-mono/latin-400.css';
import './styles.css';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import { followOldLinks } from './router.tsx';

followOldLinks();
createRoot(document.getElementById('root')!).render(<App />);
