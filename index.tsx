
import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import TermsAndConditionsModal from './components/TermsAndConditionsModal';

const rootElement = document.getElementById('root');
if (!rootElement) {
  throw new Error("Could not find root element to mount to");
}

const root = ReactDOM.createRoot(rootElement);
// nikosoko.com/terms and /privacy open the terms (which include the privacy policy) on their own, so the address can be
// linked from the app stores, M-Pesa and anywhere else that asks for a public terms or privacy page.
const legalPage = /^\/(terms|privacy)\/?$/.test(window.location.pathname);

root.render(
  <React.StrictMode>
    {legalPage ? <TermsAndConditionsModal onClose={() => window.location.assign('/')} /> : <App />}
  </React.StrictMode>
);

// Register ServiceWorker for Progressive Web App (PWA)
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register('/sw.js')
      .then((registration) => {
        console.log('NikoSoko PWA ServiceWorker registered with scope:', registration.scope);
      })
      .catch((error) => {
        console.warn('NikoSoko PWA ServiceWorker registration failed:', error);
      });
  });
}

