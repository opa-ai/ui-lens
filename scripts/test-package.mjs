import assert from 'node:assert/strict';
import { execFileSync, execSync } from 'node:child_process';
import {
  mkdtempSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { GlobalRegistrator } from '@happy-dom/global-registrator';

const root = fileURLToPath(new URL('../', import.meta.url));
const consumer = mkdtempSync(join(tmpdir(), 'ui-lens-consumer-'));
const require = createRequire(import.meta.url);

const npmOptions = {
  stdio: 'inherit',
  env: {
    ...process.env,
    npm_config_pack_destination: consumer,
    npm_config_cache: join(consumer, 'npm-cache'),
    npm_config_offline: 'true',
    npm_config_audit: 'false',
    npm_config_fund: 'false',
  },
};

try {
  execSync('npm pack', { ...npmOptions, cwd: root });
  const tarballs = readdirSync(consumer).filter((name) =>
    name.endsWith('.tgz')
  );
  assert.equal(tarballs.length, 1);
  writeFileSync(
    join(consumer, 'package.json'),
    JSON.stringify({
      private: true,
      type: 'module',
      dependencies: { '@opa-ai/ui-lens': 'file:./' + tarballs[0] },
    })
  );
  execSync('npm install', { ...npmOptions, cwd: consumer });
  const installed = join(consumer, 'node_modules', '@opa-ai', 'ui-lens');
  for (const file of ['LICENSE', 'README.md', 'SECURITY.md'])
    assert.ok(statSync(join(installed, file)).size > 0, `Empty ${file}`);

  writeFileSync(
    join(consumer, 'consumer.ts'),
    `
import { createUILens, type PageContextOptions } from '@opa-ai/ui-lens';

export function readPage(root: Element, options: PageContextOptions) {
  const lens = createUILens(options);
  lens.start();
  try {
    return lens.captureForModel(root);
  } finally {
    lens.stop();
  }
}
`
  );
  writeFileSync(
    join(consumer, 'tsconfig.json'),
    JSON.stringify({
      compilerOptions: {
        strict: true,
        module: 'NodeNext',
        target: 'ES2022',
        lib: ['ES2022', 'DOM', 'DOM.Iterable'],
        types: [],
      },
      files: ['consumer.ts'],
    })
  );
  execFileSync(
    process.execPath,
    [require.resolve('typescript/bin/tsc'), '-p', consumer],
    { stdio: 'inherit' }
  );
  const { readPage } = await import(
    pathToFileURL(join(consumer, 'consumer.js')).href
  );

  GlobalRegistrator.register({ url: 'http://localhost/orders' });
  try {
    document.body.innerHTML =
      '<main><h1>Open orders</h1><p data-ui-lens-exclude>Billing code</p></main>';
    // DOM emulators have no layout. Give the sample page a visible viewport.
    for (const element of document.querySelectorAll('*'))
      element.getBoundingClientRect = () => new DOMRect(10, 10, 160, 40);
    const result = readPage(document.body, { maxTokens: 1024 });
    assert.match(result.content, /# Open orders/);
    assert.doesNotMatch(result.content, /Billing code/);
    assert.ok(result.revision);
  } finally {
    await GlobalRegistrator.unregister();
  }
  console.log(
    'Packed package passed offline installation, TypeScript, and DOM capture.'
  );
} finally {
  rmSync(consumer, { recursive: true, force: true });
}
