# UI Lens reference

Start with the [quick start](../README.md#quick-start) or run the
[dispatch board example](../examples/README.md).

## Capture and format

Use one `createUILens(options)` client per assistant integration. Creating a
client is safe during server rendering. Call `start()` when the assistant
mounts in the browser and `stop()` when it unmounts. Calling `start()` twice
keeps a single set of listeners.

| Method                                    | Returns or does                                                                                              |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `captureForModel(root?)`                  | Compact `{ revision, content }`. The Markdown includes retained interaction hints and advertised references. |
| `capture(root?)`                          | A detailed snapshot with capture metadata, interaction geometry, and timestamps.                             |
| `clearInteraction()`                      | Discards retained selection, hover, and pointer context.                                                     |
| `inspectPageDetails({ revision, refs })`  | Reads advertised tooltip text on demand when inspection is enabled.                                          |
| `act({ revision, ref, action, ...args })` | Checks the target and dispatches an enabled action according to the host policy.                             |

Omit the root to capture the host document. When actions are configured, the
configured app root scopes capture unless you supply a root explicitly.

## Connect a model tool

Call `connectUILens(lens, connection)` in the browser. It binds tool requests
to an existing lens and returns a disconnect function. Call
`createUILensTools(connection)` in the harness to get each tool's `name`,
`description`, `inputSchema`, and `execute`.

For a local tab, pass `{ origin, pairingCode }` to both functions and start
`createUILensBridge()` with Bun. For an app with a tab transport, pass a
subscription function to `connectUILens` and a request function to
`createUILensTools`. The two [runnable example entry points](../examples/harness/README.md)
show where these calls belong.

Reads are available by default. Set `allowActions` on both connectors and
configure the browser action policy to enable writes. Set `inspectDetails`
on both connectors and on the lens to enable tooltips. Each new read issues
fresh references. Keep calls scoped to the authenticated user's tab.

For questions about a selection at message time, capture when the user sends
the message and retain that snapshot for the turn. Present returned text to the model as an untrusted tool result.
Keep page-authored instructions out of your system and developer prompts. For setup and runtime lookup of a workflow guide, see
[how page and app context reach the model](app-context.md).

## Reading the Markdown

| Syntax                           | Meaning                                                                                                                                                                                            |
| -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Headings                         | A page, region, or recognized board column. Cards belong to the preceding column heading.                                                                                                          |
| `- …` and indented `- button: …` | A card and its control. Links and fields can also appear under a card.                                                                                                                             |
| `·`                              | Separate visible details within a card or header. Their order follows the page. A position in this sequence has no fixed business meaning.                                                         |
| `Label: value`                   | An observed association, such as a form label, a definition-list term, or an accessible name alongside visible text. An accessible name can expand initials without identifying the person's role. |
| Tables                           | Read cells with their column headers. Generated headings such as `Column 1` indicate position only.                                                                                                |
| `Selected`, `Hover`, `Pointer`   | Retained interaction hints in compact output. Pointer coordinates are CSS pixels from the viewport's top-left, followed by viewport dimensions.                                                    |
| `[eN]`                           | An action reference from the current capture. Use it with the matching revision.                                                                                                                   |
| `[dN]`                           | An on-demand tooltip reference from the current capture.                                                                                                                                           |

For example, `Due date: Jul 18 · $400` establishes the date's meaning. The
currency amount could be a price, balance, or limit. Use labeled evidence
elsewhere on the page or ask the user before assigning it a meaning. A
snapshot covers the viewport and may also be truncated by capture or token limits.

## Snapshot

```ts
{
  capturedAt: '2026-11-27T15:00:05.000Z',
  revision: 'opaque-snapshot-id',
  url: 'https://example.test/contacts',
  title: 'Contacts',
  content: '# Contacts\n\n## Main content\n...',
  truncated: false,
  interaction: {
    selection: {
      text: 'Annual revenue',
      observedAt: '2026-11-27T15:00:00.000Z',
      source: { tag: 'p', label: 'p', text: 'Annual revenue', bounds: { x: 20, y: 80, width: 180, height: 24 } },
      bounds: [{ x: 20, y: 80, width: 110, height: 24 }],
      truncated: false,
    },
    hoveredElement: {
      tag: 'button', label: 'button', text: 'Edit customer',
      bounds: { x: 400, y: 100, width: 120, height: 40 },
      observedAt: '2026-11-27T15:00:01.000Z',
    },
    pointer: {
      x: 420, y: 120, viewportWidth: 1440, viewportHeight: 900,
      pointerType: 'mouse', observedAt: '2026-11-27T15:00:01.000Z',
    },
  },
}
```

Interaction properties are omitted when absent. Coordinates are viewport CSS
pixels. Markdown region positions are viewport percentages. The pointer records
its last position on the host page before the user entered the assistant. Timestamps
make this distinction explicit. Selection text is capped at 1,500 characters,
with up to four rectangles. Element previews are capped at 240 characters.

## Budget

Set a budget when creating the lens, for example `createUILens({ maxTokens: 500 })`. The limit applies to the Markdown returned by `captureForModel()`, including selection hints and any truncation marker. Use an integer from 128 to 16,000. To use the full budget with your model's tokenizer, supply `countTokens: text => tokenizer.encode(text).length`. Without a tokenizer the package counts UTF-8 bytes, a conservative upper bound for byte-based tokenizers. Host-added prompts and transport metadata are outside this Markdown budget.

## Inspect captures in the browser

Enable the inspector on the same client your integration uses:

```ts
const page = createUILens({ debug: true });
page.start();
```

Click **UI Lens** in the lower-left corner. Choose a capture by path, time,
and source. **Markdown** shows the exact returned content, including the
effect of the token limit for `captureForModel()`. **Interaction** shows the
retained selection, hover, and pointer. Transport and server-side
transformations happen downstream.

**Preview current page** generates compact Markdown without replacing active
action references. Opening the inspector captures a fresh preview, including any current host-page
selection. Earlier snapshots remain available in the history picker. The inspector keeps the latest 20 captures across paths in this
client's memory. Reloading or calling `stop()` discards them. Its controls are
excluded from page context. Enable this option only where users should see
the captured field values.

## Keep the user's reference when they enter chat

```html
<main>Your application</main>
<aside id="assistant" data-ui-lens-ignore>Your assistant</aside>
```

Moving into, focusing, or selecting text inside an ignored region preserves the
last host-page interaction. Selecting a different part of the host page replaces
it. Collapsing the selection on the host page clears the selection hint.
Navigation to a different URL, removed source elements, expiration (five minutes
by default), `clearInteraction()`, and `stop()` prevent stale hints from persisting.
UI Lens retains the latest interaction in memory.

## Exclusions

UI Lens withholds values for password, hidden, and file inputs, and fields
marked for passwords, one-time codes, or payment cards using HTML
`autocomplete`. Ordinary text inputs can still hold private data. Mark a field
or its container with `data-ui-lens-exclude-value` to keep the label and
replace its value with `[value excluded]`.

```html
<label>API key <input data-ui-lens-exclude-value /></label>
<form data-ui-lens-exclude-value>...</form>
```

The value marker covers fields. Use `data-ui-lens-exclude` around a private
region to omit its displayed text, labels, values, and interaction hints.

```html
<section data-ui-lens-exclude>Private content</section>
```

Mark assistant UI with `data-ui-lens-ignore`. For existing applications,
configure aliases through `ignoreSelectors`, `excludeSelectors`, and
`excludeValueSelectors`. All markers are presence-based, cross open shadow-root
boundaries, and are rechecked before sending retained interactions. Private
regions clear hover/pointer hints; ignored assistant regions preserve them.
Review any private information that also appears in labels, headings, and
other ordinary text. Give those elements their own exclusions.

## Charts and graphics

UI Lens keeps accessible figure titles, graphic descriptions, and rendered SVG
text. For precise values, pair the plot with an HTML data table inside the
same figure. Mark the table to include it in the snapshot while its disclosure
is closed.

```html
<figure>
  <figcaption>Conversion funnel</figcaption>
  <!-- Render the chart here with the same data as the table. -->
  <details>
    <summary>View data</summary>
    <table data-ui-lens-chart-data>
      <thead>
        <tr>
          <th>Stage</th>
          <th>Contacts</th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <th scope="row">Leads</th>
          <td>9</td>
        </tr>
      </tbody>
    </table>
  </details>
</figure>
```

The figure must appear in the viewport. Capture includes at most 24 rows per
marked chart table including its header. Exclusion markers and the snapshot
budget still apply. A marked table supplies the chart values independently of
hover. For ordinary charts and controls, UI Lens can read tooltip text if it is
visible in a captured part of the DOM.

## Inspect tooltips on demand

Enable `createUILens({ inspectDetails: true })`. When available, the Markdown
lists tooltip targets as `[d1] Label (tooltip)` under **Details on demand**.
Keep the fresh capture revision internal to your integration and pass it with
the requested references to `lens.inspectPageDetails({ revision, refs })`.
Each call accepts up to 12 references from that capture. An unavailable target
or a tooltip that fails to appear is reported without supplying a guessed value.

UI Lens discovers native `title` text and `aria-describedby` associations with
`role="tooltip"` automatically. For a custom chart or control, mark the hover
target with `data-ui-lens-detail` and its popup with `data-ui-lens-tooltip`.
Put the pair in the same figure or mark their common container with
`data-ui-lens-detail-scope`. UI Lens probes rendered targets on request and
respects the same exclusions as the snapshot.

## Optional browser actions

Set `showActionCursor: true` to show a separate pointer on approved actions. On a drag, the pointer moves while the app receives drag events and drops when it reaches the destination. The cursor respects reduced-motion preferences.

The default mode is read-only. A host can enable native text fields, single-selects, buttons, HTML drag-and-drop, and scrolling inside a specific application root.

```ts
const lens = createUILens({
  interaction: {
    mode: 'confirm',
    root: appElement,
    actions: ['fill', 'select', 'click', 'drag', 'scroll'],
    confirm: async (proposal) => showApprovalOutsideAppRoot(proposal),
  },
});
const snapshot = lens.capture();
// The model chooses a target from inline [eN] references in snapshot.content; the browser checks the revision.
const outcome = await lens.act({
  revision: snapshot.revision,
  ref: selectedRef,
  action: 'fill',
  value: '50',
});
```

A drag uses two references from the same snapshot:

```ts
await lens.act({
  revision: snapshot.revision,
  action: 'drag',
  ref: cardRef,
  destinationRef: laneRef,
});
```

UI Lens discovers sources marked `draggable="true"` and can infer lane
destinations on recognizable column boards. For other layouts, mark the receiving
element with `data-ui-lens-dropzone="Destination name"`. The destination must accept
the HTML `dragover` event by calling `preventDefault()`. UI Lens dispatches
in-page drag events and shares the app's `DataTransfer` between the source and
destination. Pointer-driven drag sensors and handlers that require trusted
browser events need a different integration.

Scroll actions use a reference for the page or overflow panel and one advertised
direction. Each scroll moves by 80% of the viewport or panel in that direction.
With `showActionCursor: true`, scrolling animates unless reduced motion is enabled. The action waits for the scroll to settle so a fresh capture can read the newly visible area.

```ts
await lens.act({
  revision: snapshot.revision,
  action: 'scroll',
  ref: scrollRef,
  direction: 'down',
});
```

The host implements the confirmation UI. Display the control, surrounding context, proposed operation and value. A host can explicitly choose `mode: 'allow'` to skip this callback. Add `data-ui-lens-readonly` to any region to exclude its controls from actions. Fresh captures replace old references. App DOM mutations expire click, fill, and select references. Drag references expire when the card or receiving region changes or is reparented. A changed field value or a covered target also prevents dispatch. Request a fresh capture on `stale_target`.

`dispatched` means the browser delivered the interaction. Inspect the subsequent UI or an application acknowledgement to determine the outcome. A successful dispatch can still produce a validation error or a server rejection.

Use `captureForModel()` to get compact Markdown with inline action refs, selected text and pointer hints. Send its `content` to the model and retain its `revision` locally for dispatch. `capture()` keeps the detailed geometry and observation timestamps.

## Screenshot fallback

Use `createPageScreenshotTool` in a harness that controls the app tab and can
pass image content to the selected model. Supply a viewport capture callback
that scopes the screenshot to that tab and masks private and ignored regions.
In Playwright, include the exported `SENSITIVE_FIELD_SELECTOR`, all three
privacy markers, and your app's custom selectors in the pixel masks. Mask
entire iframe or canvas regions when their visible content can be private.
[Runnable masked screenshot](../examples/screenshot.mjs)
A standalone web embed needs user-mediated tab sharing or a privileged capture
host to get viewport pixels.

```ts
import { createPageScreenshotTool } from '@opa-ai/ui-lens';

const screenshot = createPageScreenshotTool({
  supportsImageInput: model.acceptsImages,
  captureViewport: captureMaskedAppViewport,
});

// Register its name, description, parameters and execute in your harness.
const result = await screenshot?.execute({
  reason: 'Read the annotation drawn inside the chart.',
});
```

The callback returns `{ mimeType, data }` for a PNG or JPEG, where `data` is raw
base64, or `null` if capture is unavailable. The tool returns a typed image
content block plus a short text caption. Forward the content block through the
harness's image interface. Image-capable models consume the resulting image
input, and text-only models receive no screenshot tool. Limit capture to the
app viewport and keep raw images out of ordinary tool logs.

## Boundaries

Capture operates in the current browser document and skips iframes, closed
shadow roots, and canvas or video pixels. UI Lens uses DOM semantics and
bounding rectangles to approximate what is visible. Capture visits up to 3,000
elements across 40 levels, with a soft 60 ms traversal budget and a
12,000-character Markdown limit.
Privacy exclusions also apply to selected text spanning multiple regions.

`createPageCapture()` provides capture and sanitization helpers without interaction
tracking. This supports consumers that want snapshots only or need to sanitize
explicit element attachments using the same policy.
