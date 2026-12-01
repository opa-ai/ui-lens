# Connect an agent harness to a browser tab

The browser opens one WebSocket to a loopback bridge. Each time the harness
calls a tool, it sends an authenticated HTTP `POST /tool` to that bridge.
The bridge forwards the call to the paired tab over the WebSocket, waits for
the reply, and returns it in the HTTP response.

## Run the example

From the UI Lens source checkout, use Bun 1.4.4 and Node.js 24. This demo
connects one local tab and requires no model account or API key.

```sh
bun install --frozen-lockfile
bun run demo
```

Open the **Paired harness** URL printed by the server and wait for **Connected to the local
harness**. In another terminal in the same checkout, run the printed
`export UI_LENS_PAIRING_CODE=…` command. Then read the page.

```sh
bun run demo:harness
```

This runs `getPageContext`. The terminal and the tab's **Model Markdown**
panel show the same capture. To try a write, copy the element reference beside
**Cartons** into this command in place of `ELEMENT_REF`.

```sh
bun run demo:harness actOnPage '{"action":"fill","ref":"ELEMENT_REF","value":"8"}'
```

Approve the edit in the browser and run `bun run demo:harness` again to see
the updated value. To read the pickup tooltip, copy its detail reference
from the latest capture and pass it to `inspectPageDetails`.

```sh
bun run demo:harness inspectPageDetails '{"refs":["DETAIL_REF"]}'
```

## Use the APIs in your app and harness

**In the browser**, start UI Lens and pass the pairing configuration to the
connector. Disconnect it and stop the lens on unmount.

```js
import { createUILens, connectUILens } from '@opa-ai/ui-lens';

const lens = createUILens();
lens.start();
const disconnect = connectUILens(lens, { origin, pairingCode });
```

**In the harness**, pass the same session's pairing configuration to the
factory.

```js
import { createUILensTools } from '@opa-ai/ui-lens';

const tools = createUILensTools({ origin, pairingCode });
const { name, description, inputSchema, execute } = tools.getPageContext;
```

Register the name, description, and schema in your harness. When the model
calls that tool, invoke `execute(args)` and return the result under the
model's tool call ID. The browser keeps the revision and allocates fresh
references on each read. The next read verifies the outcome of an action.

Reads are enabled by default. For actions, set `allowActions: true` on both
APIs and configure the lens's own action policy. For tooltips, set
`inspectDetails: true` on both APIs and on the lens.

[Browser example](browser.mjs) · [Harness example](harness.mjs) · [Local bridge](server.mjs)

## Pair a tab

The local example uses `createUILensBridge()` with `Bun.serve(bridge.serverOptions)`.
It binds to loopback, pairs a single tab, and checks both the pairing code and
the browser origin. Anyone with the code can request tools from the local
server. Keep the URL and code out of shared logs and screenshots. Stopping
the server ends that pairing.

An app with an authenticated tab connection can pass a transport function to
each API. In the browser, provide a function that subscribes the supplied
handler to tool requests and returns an unsubscribe function. In the harness,
provide a function that sends a call to that tab and returns its reply.
Bind the connection to the authenticated user's tab and propagate cancellation.

## Keep users and records isolated

For a multi-user app, bind each connected tab on the server to the authenticated
user, their workspace, and a tab ID. Route tool calls through the binding for
the current agent session. Use session identity to look up that binding.
Disconnect the old tab binding on logout or workspace switch.

The app's backend authorizes each edit or delete using the same authenticated
session it would use for a manual click. For example, a deal update resolves the
workspace from the session, looks up the deal within that workspace, and checks
whether the user may edit it. Apply these checks before mutating the record.
The browser's scope and approval policy control which UI interactions happen.
Record access remains the app's responsibility.

Use an asynchronous in-page confirmation when you need the browser to process
request cancellation while the user decides.
