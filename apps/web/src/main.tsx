import { createRoot } from 'react-dom/client';
import './design/tokens.css';
import './design/themes.css';
import './design/components.css';
import './design/polish.css';
import { App } from './App';

createRoot(document.getElementById('root')!).render(<App />);

// Offline app shell: production web builds only (never in the Tauri desktop shell or dev server).
if (import.meta.env.PROD && 'serviceWorker' in navigator && !('__TAURI_INTERNALS__' in window)) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./service-worker.js').catch(err => console.warn('Service worker not registered:', err));
  });
}
