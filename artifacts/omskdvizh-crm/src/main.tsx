import { createRoot } from 'react-dom/client';

import App from './App';
import { ErrorBoundary } from '@/components/error-boundary';

import './index.css';

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    if (import.meta.env.PROD) {
      void navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`, {
        scope: import.meta.env.BASE_URL,
      }).catch((error: unknown) => console.warn('PWA service worker was not registered', error));
      return;
    }

    void navigator.serviceWorker.getRegistrations().then(async (registrations) => {
      const appScope = new URL(import.meta.env.BASE_URL, window.location.origin).pathname;
      await Promise.all(
        registrations
          .filter((registration) => new URL(registration.scope).pathname === appScope)
          .map((registration) => registration.unregister()),
      );
      await caches.delete('omskdvizh-shell-v1');
    }).catch((error: unknown) => console.warn('Preview service worker cleanup failed', error));
  }, { once: true });
}

const telegramBridge = document.createElement('script');
telegramBridge.src = 'https://telegram.org/js/telegram-web-app.js?62';
telegramBridge.async = true;
telegramBridge.addEventListener('load', () => {
  window.dispatchEvent(new Event('omskdvizh:telegram-web-app-ready'));
}, { once: true });
document.head.append(telegramBridge);

createRoot(document.getElementById('root')!, {
  // Keeps caught errors off reportError(), which would raise the dev overlay.
  onCaughtError: (error, errorInfo) => {
    console.error(error, errorInfo.componentStack);
  },
}).render(
  <ErrorBoundary>
    <App />
  </ErrorBoundary>,
);
