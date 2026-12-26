import React from 'react';
import ReactDOM from 'react-dom/client';
import { App } from './App';
import { ErrorBoundary } from './components/ErrorBoundary';
import './styles/studio.css';

declare global {
  interface Window {
    __JXL_OFFLINE_READY__?: boolean;
  }
}

function registerOfflineServiceWorker(): void {
  const env = (
    import.meta as ImportMeta & { env?: { PROD?: boolean; BASE_URL?: string } }
  ).env;
  if (!env?.PROD || typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
    return;
  }

  const markReady = () => {
    window.__JXL_OFFLINE_READY__ = true;
    window.dispatchEvent(new CustomEvent('jxl-offline-ready'));
  };

  window.addEventListener('load', () => {
    const swUrl = `${env.BASE_URL ?? '/'}sw.js`;
    navigator.serviceWorker
      .register(swUrl)
      .then((registration) => {
        if (registration.active && navigator.serviceWorker.controller) {
          markReady();
        }
        registration.addEventListener('updatefound', () => {
          const installing = registration.installing;
          if (!installing) return;
          installing.addEventListener('statechange', () => {
            if (installing.state === 'activated') {
              markReady();
            }
          });
        });
      })
      .catch((err) => {
        console.warn('Service worker registration failed:', err);
      });

    navigator.serviceWorker.ready.then(() => {
      markReady();
    });
  });
}

registerOfflineServiceWorker();

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </React.StrictMode>
);
