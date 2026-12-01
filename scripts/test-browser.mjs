import assert from 'node:assert/strict';
import { chromium, expect } from '@playwright/test';
import { createAgentHarness } from '../examples/harness/harness.mjs';
import { createDemoBridge } from '../examples/harness/server.mjs';

function startDemo() {
  for (let attempt = 1; ; attempt++) {
    const reservation = Bun.listen({
      hostname: '127.0.0.1',
      port: 0,
      socket: { data() {} },
    });
    const bridge = createDemoBridge(reservation.port);
    reservation.stop();
    try {
      return { bridge, server: Bun.serve(bridge.serverOptions) };
    } catch (error) {
      if (error.code !== 'EADDRINUSE' || attempt >= 3) throw error;
    }
  }
}

const { bridge, server } = startDemo();
let browser;
try {
  browser = await chromium.launch();
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  const url = `${bridge.origin}/examples/dispatch.html`;
  let sockets = 0;
  const receivedTools = [];
  page.on('websocket', (socket) => {
    sockets++;
    socket.on('framereceived', ({ payload }) => {
      const { tool } = JSON.parse(payload);
      if (tool) receivedTools.push(tool);
    });
  });
  await page.goto(url);
  await page.getByRole('button', { name: 'Read page' }).click();
  await expect(page.getByRole('status')).toHaveText('Page captured.');
  assert.equal(
    sockets,
    0,
    'The standalone demo should not open a harness socket'
  );
  // Only a browser performs native slot assignment for both elements and text.
  const slotCaptures = await page.evaluate(async () => {
    const { lens } = await import('/examples/dispatch.js');
    const host = document.createElement('div');
    const span = document.createElement('span');
    span.textContent = 'Slotted element';
    host.append(span, 'Slotted text');
    const region = document.createElement('section');
    region.append(document.createElement('slot'));
    host.attachShadow({ mode: 'open' }).append(region);
    document.querySelector('main').prepend(host);
    const before = lens.captureForModel(host).content;
    region.setAttribute('data-ui-lens-exclude', '');
    return { before, after: lens.captureForModel(host).content };
  });
  for (const sample of ['Slotted element', 'Slotted text']) {
    assert.ok(slotCaptures.before.includes(sample));
    assert.ok(!slotCaptures.after.includes(sample));
  }
  // Open the paired URL in the same tab that was running the standalone demo.
  await page.goto(`${url}#${bridge.pairingCode}`);
  await expect(page.getByRole('status')).toHaveText(
    'Connected to the local harness.'
  );
  assert.equal(sockets, 1);
  const markdown = page.locator('#markdown');
  await expect(markdown).toBeEmpty();
  await expect(page.getByRole('button', { name: 'Read page' })).toBeHidden();
  const cartons = page.getByRole('spinbutton', { name: 'Cartons' });
  await expect(cartons).toHaveValue('4');
  await expect(
    page.getByRole('textbox', { name: 'Carrier account' })
  ).toHaveValue('DEMO-ACCOUNT-42');

  const readOnly = createAgentHarness(bridge);
  assert.deepEqual(
    readOnly.tools.map((tool) => tool.name),
    ['getPageContext']
  );
  const agent = createAgentHarness(bridge, {
    allowActions: true,
    inspectDetails: true,
  });
  assert.deepEqual(agent.tools.map((tool) => tool.name).sort(), [
    'actOnPage',
    'getPageContext',
    'inspectPageDetails',
  ]);
  for (const definition of agent.tools) {
    assert.equal(definition.type, 'function');
    assert.equal(definition.strict, false);
    assert.ok(definition.description);
    assert.equal(definition.parameters.type, 'object');
    assert.equal(definition.parameters.additionalProperties, false);
  }
  let nextCall = 0;
  async function call(harness, name, args = '{}') {
    const id = 'test-' + ++nextCall;
    const reply = await harness.runToolCall({
      call_id: id,
      name,
      arguments: args,
    });
    assert.equal(reply.type, 'function_call_output');
    assert.equal(reply.call_id, id);
    return JSON.parse(reply.output);
  }
  for (const [name, args] of [
    ['actOnPage', '{}'],
    ['unknownTool', '{}'],
    ['getPageContext', '{'],
    ['getPageContext', 'null'],
  ]) {
    assert.ok((await call(readOnly, name, args)).error);
  }
  assert.deepEqual(receivedTools, []);
  await expect(markdown).toBeEmpty();

  async function readPage() {
    const { content } = await call(agent, 'getPageContext');
    assert.equal(await markdown.textContent(), content);
    assert.match(content, /# Dispatch board/);
    assert.match(content, /Carrier account/);
    assert.doesNotMatch(content, /DEMO-ACCOUNT-42/);
    return content;
  }
  async function fillCartons(approve) {
    const content = await readPage();
    const ref = content.match(/\[(e[0-9a-z]+)\] fill [^\n]*Cartons/)?.[1];
    assert.ok(ref, 'Cartons must advertise a fill reference');
    const [, outcome] = await Promise.all([
      page.waitForEvent('dialog', { timeout: 5000 }).then(async (dialog) => {
        const prompt = dialog.message();
        if (approve) await dialog.accept();
        else await dialog.dismiss();
        assert.equal(prompt, 'Allow fill on Cartons (8)?');
      }),
      call(
        agent,
        'actOnPage',
        JSON.stringify({ action: 'fill', ref, value: '8' })
      ),
    ]);
    return outcome.status;
  }

  assert.equal(await fillCartons(false), 'denied');
  await expect(cartons).toHaveValue('4');
  assert.equal(await fillCartons(true), 'dispatched');
  await expect(cartons).toHaveValue('8');
  const updated = await readPage();
  assert.match(updated, /Cartons[^\n]*:\s*8\b/);
  const tooltipRef = updated.match(/\[(d[0-9a-z]+)\] Pickup cutoff/)?.[1];
  assert.ok(tooltipRef, 'Pickup cutoff must advertise a detail reference');
  const details = await call(
    agent,
    'inspectPageDetails',
    JSON.stringify({ refs: [tooltipRef] })
  );
  assert.equal(details.items[0]?.text, 'Pickup closes at 16:30 local time.');
  assert.deepEqual(receivedTools, [
    'getPageContext',
    'actOnPage',
    'getPageContext',
    'actOnPage',
    'getPageContext',
    'inspectPageDetails',
  ]);
  assert.deepEqual(errors, []);
  console.log(
    'Chromium passed agent tool registration, WebSocket capture, tooltip inspection, and action confirmation.'
  );
} finally {
  try {
    await browser?.close();
  } finally {
    await server.stop(true);
  }
}
