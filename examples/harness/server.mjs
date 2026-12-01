import { createUILensBridge } from '../../dist/index.js';

const files = new Map([
  ['/examples/dispatch.js', new URL('../dispatch.js', import.meta.url)],
  ['/examples/harness/browser.mjs', new URL('./browser.mjs', import.meta.url)],
  ['/dist/index.js', new URL('../../dist/index.js', import.meta.url)],
]);
const app = Bun.file(new URL('../dispatch.html', import.meta.url));

export function createDemoBridge(port) {
  return createUILensBridge({
    port,
    fetch(request) {
      if (request.method !== 'GET') return new Response(null, { status: 405 });
      const { pathname } = new URL(request.url);
      if (pathname === '/examples/dispatch.html') {
        return new Response(app, {
          headers: { 'Content-Type': 'text/html; charset=utf-8' },
        });
      }
      const file = files.get(pathname);
      return file
        ? new Response(Bun.file(file), {
            headers: { 'Content-Type': 'text/javascript' },
          })
        : new Response('Not found.', { status: 404 });
    },
  });
}

if (import.meta.main) {
  const bridge = createDemoBridge();
  Bun.serve(bridge.serverOptions);
  const url = `${bridge.origin}/examples/dispatch.html`;
  console.log(`Paired harness: ${url}#${bridge.pairingCode}`);
  console.log('In a second terminal in this checkout, run:');
  console.log(`  export UI_LENS_PAIRING_CODE=${bridge.pairingCode}`);
  console.log('  bun run demo:harness');
  console.log(`Standalone browser demo: ${url}`);
}
