import { connectUILens } from '../../dist/index.js';
import { lens, startStandaloneDemo } from '../dispatch.js';

const pairingCode = location.hash.slice(1);
// Opening the other printed URL in this tab changes only the fragment.
window.addEventListener('hashchange', () => location.reload());
if (pairingCode) {
  const status = document.querySelector('#result');
  const markdown = document.querySelector('#markdown');

  document.querySelector('#controls-title').textContent = 'Paired harness';
  document.querySelector('#harness-help').hidden = false;
  let disconnect;
  function connect() {
    status.textContent = 'Connecting to the local harness…';
    markdown.textContent = '';
    const close = connectUILens(
      lens,
      { origin: location.origin, pairingCode },
      {
        allowActions: true,
        inspectDetails: true,
        onCapture: (content) => {
          markdown.textContent = content;
        },
        onConnectionChange: (connected) => {
          if (disconnect !== close) return;
          status.textContent = connected
            ? 'Connected to the local harness.'
            : 'Harness disconnected. Reopen the paired URL from the demo server.';
        },
      }
    );
    disconnect = close;
  }
  connect();
  window.addEventListener('pagehide', () => {
    disconnect();
    disconnect = undefined;
  });
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) connect();
  });
} else {
  startStandaloneDemo();
}
