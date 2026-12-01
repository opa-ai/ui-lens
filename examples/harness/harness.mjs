// In an installed app, import from '@opa-ai/ui-lens'.
import { createUILensTools } from '../../dist/index.js';

// This example uses Responses-style function calls. Create one registry per
// paired session so a call always goes back to the user's own tab.
export function createAgentHarness(connection, options) {
  const registered = Object.values(createUILensTools(connection, options));
  const handlers = new Map(registered.map((tool) => [tool.name, tool]));
  const tools = registered.map(({ name, description, inputSchema }) => ({
    type: 'function',
    name,
    description,
    parameters: inputSchema,
    strict: false,
  }));

  async function runToolCall(call, { signal } = {}) {
    signal?.throwIfAborted();
    const reply = (result) => ({
      type: 'function_call_output',
      call_id: call.call_id,
      output: JSON.stringify(result),
    });
    const tool = handlers.get(call.name);
    if (!tool) return reply({ error: 'Unknown or disabled UI Lens tool.' });

    let input;
    try {
      input = JSON.parse(call.arguments);
    } catch {
      return reply({ error: 'Tool arguments must be a JSON object.' });
    }
    if (!input || typeof input !== 'object' || Array.isArray(input))
      return reply({ error: 'Tool arguments must be a JSON object.' });

    try {
      return reply(await tool.execute(input, { signal }));
    } catch {
      signal?.throwIfAborted();
      return reply({
        error:
          'Tool request failed. Check the local server, paired tab, and pairing code.',
      });
    }
  }
  return { tools, runToolCall };
}

if (import.meta.main) {
  const pairingCode = process.env.UI_LENS_PAIRING_CODE;
  if (!pairingCode) {
    console.error(
      'Run the export command printed by the demo server in this terminal.'
    );
    process.exit(1);
  }

  const harness = createAgentHarness(
    { origin: 'http://127.0.0.1:4818', pairingCode },
    { allowActions: true, inspectDetails: true }
  );
  // A real model supplies these fields. The CLI lets you try the same call
  // without a provider account or model key.
  const [name = 'getPageContext', args = '{}'] = process.argv.slice(2);
  const result = await harness.runToolCall({
    call_id: crypto.randomUUID(),
    name,
    arguments: args,
  });
  const payload = JSON.parse(result.output);
  if (payload.error) {
    console.error(payload.error);
    process.exitCode = 1;
  } else {
    console.log(payload.content ?? JSON.stringify(payload, null, 2));
  }
}
