import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import './index.css';

const rootEl = document.getElementById('root');
if (!rootEl) {
  throw new Error('Elemento #root não encontrado.');
}

createRoot(rootEl).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

if (
  import.meta.env.PROD &&
  typeof window !== 'undefined' &&
  'serviceWorker' in navigator
) {
  window.addEventListener('load', () => {
    const hadController = Boolean(navigator.serviceWorker.controller);
    let reloading = false;

    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hadController || reloading) return;
      try {
        const lastReloadRaw = sessionStorage.getItem('sala-sw-reloaded-at');
        const lastReload = lastReloadRaw ? Number(lastReloadRaw) : 0;
        if (lastReload && Date.now() - lastReload < 10_000) {
          return;
        }
        sessionStorage.setItem('sala-sw-reloaded-at', String(Date.now()));
      } catch {
        // Ignora falhas de sessionStorage em modos restritos
      }
      reloading = true;
      window.location.reload();
    });

    navigator.serviceWorker
      .register('./sw.js', { scope: './', updateViaCache: 'none' })
      .then((registration) => {
        void registration.update().catch(() => {});
      })
      .catch(() => {
        // Ignora falhas em ambientes onde Service Worker não é suportado (ex.: Capacitor WebView)
      });
  });
}
