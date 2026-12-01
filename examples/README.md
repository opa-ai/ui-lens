# UI Lens examples

UI Lens has one dispatch board demo with two modes. Both use the same board
and synthetic shipment data. The demo runs locally without an account or
model API key.

- [Standalone browser demo](#standalone-browser-demo) lets you try UI Lens
  reads and actions using buttons beside the board.
- [Paired harness](#paired-harness) lets you call UI Lens tools from a second
  terminal. A local bridge forwards those calls to the browser tab.

## Start the demo

From the UI Lens source checkout, use Bun 1.4.4 and Node.js 24.

```sh
bun install --frozen-lockfile
bun run demo
```

The server prints a URL for each mode. Open the URL for the mode you want to try.

## Paired harness

1. Open the **Paired harness** URL printed by the server. The tab opens a
   WebSocket to the local bridge and displays **Connected to the local harness**.
2. In a second terminal in the same checkout, run the printed
   `export UI_LENS_PAIRING_CODE=…` command, then `bun run demo:harness`.
3. Compare the Markdown in the terminal with the preview in the tab. Change
   the carton count on the board and run the command again to read the updated
   value.

The command sends `getPageContext` to the bridge over HTTP. The bridge
forwards the request over the tab's WebSocket and returns the tab's reply to
the command. The page captures on demand. For an edit requiring approval or
a tooltip lookup, follow the [harness walkthrough](harness/README.md).

## Standalone browser demo

Open the **Standalone browser demo** URL from the same server to call the
browser APIs directly with the buttons beside the board.
[App markup](dispatch.html) · [UI Lens integration](dispatch.js)

| Try this                                                  | What to look for                                                                                                               |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Select **Destination: Austin**, then click **Read page**. | `captureForModel()` includes the selection and the page Markdown. The assistant panel and carrier account value are excluded.  |
| Click **Read pickup tooltip**.                            | `inspectPageDetails()` reads the exact cutoff from the button's native tooltip.                                                |
| Click **Set cartons to 8**.                               | `act()` asks for approval, fills the field, then refreshes the Markdown. Cancel the confirmation to leave the value as it was. |
| Click **Move shipment to Ready**.                         | `act()` uses the shipment and destination refs from the same snapshot. The app's drop handler moves the card.                  |
| Click **Scroll delivery log**.                            | `act()` scrolls the named panel. The sample refreshes the snapshot after the scroll.                                           |

In your app, import from `@opa-ai/ui-lens`. Use one lens per browser
document. Send `captureForModel().content` as the read tool result and keep the
matching revision in the host so the model can refer to an advertised element
without managing revisions. Capture again after an action to verify the
observable outcome.

## Capture an optional screenshot

[screenshot.mjs](screenshot.mjs) uses Playwright as the capture host. Keep the
dispatch board server running. From a second terminal in the same checkout,
install the Chromium browser and run the script.

```sh
bun x playwright install chromium
node examples/screenshot.mjs /tmp/ui-lens-viewport.png
```

The host masks the ignored panel, marked private regions and field values,
and fields matching `SENSITIVE_FIELD_SELECTOR` before capture. Add your
app's custom exclusions to the mask when adapting this example.
UI Lens wraps the PNG as an image content block. A model harness would pass
that block to a vision-capable model when a question needs pixels. The example
writes the decoded PNG to the path you supply.
