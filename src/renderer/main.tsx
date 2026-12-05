import { createRoot } from 'react-dom/client';
import { App } from './App';
import './styles.css';
import './liquid/liquid.css';
import { adjustSelfTest } from './selftest';
(window as unknown as { __sfColourCheck: typeof adjustSelfTest }).__sfColourCheck = adjustSelfTest;

createRoot(document.getElementById('root')!).render(<App />);
