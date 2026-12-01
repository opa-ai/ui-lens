import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, expect, spyOn, test } from 'bun:test';

GlobalRegistrator.register({
  url: 'http://localhost/contacts',
  width: 1000,
  height: 800,
});
const { createUILens, createPageCapture, SENSITIVE_FIELD_SELECTOR } =
  await import('./index');
type Client = ReturnType<typeof createUILens>;
let client: Client;
afterAll(() => GlobalRegistrator.unregister());
afterEach(() => client.stop());
function element(selector: string): Element {
  const found = document.querySelector(selector);
  if (!found) throw new Error(`Missing ${selector}`);
  return found;
}
function point(selector: string, x = 120, y = 140) {
  element(selector).dispatchEvent(
    new PointerEvent('pointermove', {
      bubbles: true,
      composed: true,
      clientX: x,
      clientY: y,
      pointerType: 'mouse',
    })
  );
}
function select(selector: string, start: number, end: number) {
  const text = element(selector).firstChild;
  if (!text) throw new Error('Missing text');
  const range = document.createRange();
  range.setStart(text, start);
  range.setEnd(text, end);
  const selection = document.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
  document.dispatchEvent(new Event('selectionchange'));
}
beforeEach(() => {
  window.history.replaceState({}, '', '/contacts');
  document.body.innerHTML =
    '<main><p id="text">Customer account details</p><button id="target">Edit customer</button><p id="private" data-ui-lens-exclude>private text</p><input id="value" data-ui-lens-exclude-value value="private value"><div data-ui-lens-ignore><textarea id="assistant"></textarea></div></main>';
  for (const el of [document.body, ...document.querySelectorAll('*')])
    el.getBoundingClientRect = () => ({
      x: 10,
      y: 20,
      left: 10,
      top: 20,
      right: 110,
      bottom: 60,
      width: 100,
      height: 40,
      toJSON: () => ({}),
    });
  client = createUILens();
  client.start();
});

test('retains text selection, last host hover and pointer coordinates when entering assistant chrome', () => {
  select('#text', 0, 8);
  point('#target');
  const initial = client.capture().interaction;
  expect(initial?.selection?.text).toBe('Customer');
  expect(initial?.hoveredElement?.text).toBe('Edit customer');
  expect(initial?.pointer).toMatchObject({
    x: 120,
    y: 140,
    pointerType: 'mouse',
    viewportWidth: 1000,
  });
  point('#assistant', 900, 700);
  const assistant = element('#assistant');
  if (!(assistant instanceof HTMLTextAreaElement))
    throw new Error('Expected textarea');
  assistant.focus();
  assistant.value = 'Explain this';
  assistant.setSelectionRange(0, 7);
  assistant.dispatchEvent(new Event('select', { bubbles: true }));
  document.getSelection()?.removeAllRanges();
  document.dispatchEvent(new Event('selectionchange'));
  expect(client.capture().interaction).toEqual(initial);
});

test('protected text and field values never appear in interaction hints', () => {
  select('#private', 0, 7);
  point('#private');
  expect(client.capture().interaction).toBeUndefined();
  const value = element('#value');
  if (!(value instanceof HTMLInputElement)) throw new Error('Expected input');
  value.focus();
  value.setSelectionRange(0, 7);
  value.dispatchEvent(new Event('select', { bubbles: true }));
  point('#value');
  expect(client.capture().interaction).toBeUndefined();
});

test('credential and payment fields are masked across capture, selection and action discovery', () => {
  const input = document.createElement('input');
  input.setAttribute('aria-label', 'Billing field');
  element('main').append(input);
  input.getBoundingClientRect = () => new DOMRect(10, 10, 100, 40);
  const hit = spyOn(document, 'elementFromPoint').mockReturnValue(input);
  const writer = createUILens({
    interaction: { mode: 'allow', root: document.body, actions: ['fill'] },
  });
  const page = createPageCapture();
  try {
    for (const [type, autocomplete] of [
      ['password', 'off'],
      ['text', 'section-login CURRENT-PASSWORD webauthn'],
      ['text', 'new-password'],
      ['text', 'one-time-code'],
      ['text', 'section-order billing cc-number'],
      ['text', 'cc-csc'],
      ['hidden', 'off'],
    ]) {
      input.type = type;
      input.value = 'synthetic-sensitive-value';
      input.setAttribute('autocomplete', autocomplete);
      expect(input.matches(SENSITIVE_FIELD_SELECTOR)).toBe(true);
      expect(page.readValue(input)).toBe('[value excluded]');
      expect(page.describe(input)?.text).toBe('[value excluded]');
      if (type !== 'hidden') {
        input.focus();
        input.setSelectionRange(0, 9);
        input.dispatchEvent(new Event('select', { bubbles: true }));
      }
      input.dispatchEvent(new PointerEvent('pointermove', { bubbles: true }));
      expect(client.capture().interaction).toBeUndefined();
      expect(client.captureForModel().content).not.toContain(input.value);
      const snapshot = writer.capture();
      expect(snapshot.content).not.toContain(input.value);
      expect(snapshot.targets).toEqual([]);
    }
    input.type = 'file';
    expect(page.readValue(input)).toBe('[value excluded]');
    input.type = 'text';
    input.setAttribute('autocomplete', 'off');
    input.value = 'Ordinary input';
    expect(page.readValue(input)).toBe('Ordinary input');
    expect(writer.captureForModel().content).toContain('Ordinary input');
  } finally {
    writer.stop();
    hit.mockRestore();
  }
});

test('sanitization helpers and accessible names respect exclusions in the live DOM', () => {
  const main = element('main');
  main.className = 'billing';
  main.innerHTML =
    '<label for="amount">Amount <span class="private">Private label</span></label><input id="amount" value="15"><div class="private"><input value="private input"><span>Private note</span></div>';
  const page = createPageCapture({ excludeSelectors: ['.billing .private'] });
  expect(page.labelText(element('label')).trim()).toBe('Amount');
  expect(page.describe(element('#amount'))?.label).toBe('Amount');
  expect(page.labelText(element('.private'))).toBe('');
  expect(page.readValue(element('div.private input'))).toBe('[value excluded]');
  expect(page.readValue(element('div.private span'))).toBe('[value excluded]');
});

test('capturing beneath a masked editable region keeps its text private', () => {
  const main = element('main');
  main.innerHTML =
    '<div contenteditable="true" data-ui-lens-exclude-value><p><span id="inner">Private field text</span></p></div>';
  const inner = element('#inner');
  inner.getBoundingClientRect = () => new DOMRect(10, 10, 100, 40);
  expect(client.captureForModel(inner).content).not.toContain(
    'Private field text'
  );
  expect(createPageCapture().describe(inner)).toBeUndefined();
});

test('a selection extending outside the capture root is omitted', () => {
  const outside = document.createElement('p');
  outside.textContent = 'Outside the application';
  document.body.append(outside);
  const range = document.createRange();
  range.setStart(element('#text').firstChild!, 0);
  range.setEnd(outside.firstChild!, outside.textContent.length);
  const selection = document.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
  document.dispatchEvent(new Event('selectionchange'));
  expect(client.capture().interaction?.selection?.text).toContain(
    'Outside the application'
  );
  expect(
    client.capture(element('main')).interaction?.selection
  ).toBeUndefined();
  expect(client.captureForModel(element('main')).content).not.toContain(
    'Outside the application'
  );
});

test('scoped captures omit external label text and invalidate skipped tooltip refs', async () => {
  document.body.innerHTML =
    '<article><label id="other" for="field">Outside the app</label><main><input id="field"><button id="hint" title="Details" aria-labelledby="other">Show</button></main></article>';
  for (const node of document.querySelectorAll('*')) {
    node.getBoundingClientRect = () => new DOMRect(10, 10, 100, 40);
    if (node instanceof HTMLElement) node.style.visibility = 'visible';
  }
  const root = element('main');
  const hit = spyOn(document, 'elementFromPoint').mockReturnValue(
    element('#hint')
  );
  const lens = createUILens({
    inspectDetails: true,
    interaction: { mode: 'allow', root: document.body, actions: ['click'] },
  });
  lens.start();
  try {
    point('#hint');
    const scoped = lens.capture(root);
    expect(scoped.content).not.toContain('Outside the app');
    expect(scoped.interaction?.hoveredElement?.label).not.toContain(
      'Outside the app'
    );
    expect(scoped.targets?.[0]?.context).toBe('');
    expect(scoped.detailRefs).toEqual(['d1']);
    lens.capture(root, { includeDetails: false });
    expect(
      await lens.inspectPageDetails({ revision: scoped.revision, refs: ['d1'] })
    ).toEqual({ status: 'unavailable', items: [] });
  } finally {
    lens.stop();
    hit.mockRestore();
  }
});

test('selections spanning a protected region omit its text', () => {
  const main = element('main');
  const range = document.createRange();
  range.selectNodeContents(main);
  document.getSelection()?.removeAllRanges();
  document.getSelection()?.addRange(range);
  document.dispatchEvent(new Event('selectionchange'));
  const result = client.capture().interaction;
  expect(result?.selection?.text).toContain('Customer account details');
  expect(result?.selection?.text).not.toContain('private text');
  expect(result?.selection?.text).not.toContain('private value');
  expect(result?.selection?.text).not.toContain('Explain this');
});

test('captures native input selections and rechecks exclusions before sending', () => {
  const input = document.createElement('input');
  input.setAttribute('aria-label', 'Search');
  input.value = 'Customer account';
  element('main').append(input);
  input.focus();
  input.setSelectionRange(0, 8);
  input.dispatchEvent(new Event('select', { bubbles: true }));
  expect(client.capture().interaction?.selection?.text).toBe('Customer');
  input.setAttribute('data-ui-lens-exclude-value', '');
  expect(client.capture().interaction?.selection).toBeUndefined();
});

test('navigation, removed elements, explicit clearing and stop discard stale hints', () => {
  point('#target');
  element('#target').remove();
  expect(client.capture().interaction).toBeUndefined();
  point('#text');
  window.history.pushState({}, '', '/deals');
  expect(client.capture().interaction).toBeUndefined();
  point('#text');
  client.clearInteraction();
  expect(client.capture().interaction).toBeUndefined();
  point('#text');
  client.stop();
  point('#text');
  expect(client.capture().interaction).toBeUndefined();
  client.start();
  point('#text');
  expect(client.capture().interaction?.hoveredElement).toBeDefined();
});

test('hints expire and start is idempotent', () => {
  client.start();
  point('#target');
  const clock = spyOn(Date, 'now').mockReturnValue(Date.now() + 300001);
  try {
    expect(client.capture().interaction).toBeUndefined();
  } finally {
    clock.mockRestore();
  }
});

test('capture is returned by value and callers cannot mutate future pointer hints', () => {
  point('#target');
  const snapshot = client.capture();
  if (snapshot.interaction?.pointer) snapshot.interaction.pointer.x = 999;
  expect(client.capture().interaction?.pointer?.x).toBe(120);
});

test('host-page selection resumes after focusing the assistant and supports open shadow roots', () => {
  const assistant = element('#assistant');
  if (!(assistant instanceof HTMLTextAreaElement))
    throw new Error('Expected textarea');
  point('#assistant');
  assistant.focus();
  point('#text');
  select('#text', 9, 16);
  expect(client.capture().interaction?.selection?.text).toBe('account');
  const host = document.createElement('div');
  document.body.append(host);
  const shadow = host.attachShadow({ mode: 'open' });
  shadow.innerHTML = '<button>Shadow action</button>';
  const button = shadow.querySelector('button');
  if (!button) throw new Error('Missing shadow button');
  button.dispatchEvent(
    new PointerEvent('pointermove', {
      bubbles: true,
      composed: true,
      clientX: 30,
      clientY: 40,
    })
  );
  expect(client.capture().interaction?.hoveredElement?.text).toBe(
    'Shadow action'
  );
  host.setAttribute('data-ui-lens-exclude', '');
  expect(client.capture().interaction?.hoveredElement).toBeUndefined();
});

test('slotted controls, descendants and text inherit live privacy markers from their slot', async () => {
  const host = document.createElement('div');
  element('main').append(host);
  const shadow = host.attachShadow({ mode: 'open' });
  shadow.innerHTML = '<section><slot></slot></section>';
  const slot = shadow.querySelector('slot')!;
  const region = shadow.querySelector('section')!;
  host.innerHTML =
    '<div><input id="slotted-field" aria-label="Fixture" value="Slotted value"><span id="slotted-text">Slotted description</span></div>Direct slotted text';
  const input = host.querySelector('input')!;
  for (const node of [host, ...host.querySelectorAll('*')])
    node.getBoundingClientRect = () => new DOMRect(10, 10, 100, 40);
  // Happy DOM resolves assignments through the slot; browsers expose assignedSlot as well.
  for (const node of slot.assignedNodes())
    Object.defineProperty(node, 'assignedSlot', { get: () => slot });
  const hit = spyOn(document, 'elementFromPoint').mockReturnValue(input);
  const writer = createUILens({
    interaction: { mode: 'allow', root: host, actions: ['fill'] },
  });
  writer.start();
  try {
    point('#slotted-text');
    select('#slotted-text', 0, 7);
    const before = writer.capture();
    expect(before.content).toContain('Slotted value');
    expect(before.interaction?.selection?.text).toBe('Slotted');
    region.setAttribute('data-ui-lens-exclude', '');
    expect(
      await writer.act({
        revision: before.revision,
        ref: 'e1',
        action: 'fill',
        value: 'Updated',
      })
    ).toEqual({ status: 'stale_target' });
    expect(input.value).toBe('Slotted value');
    expect(writer.captureForModel().content).not.toMatch(/Slotted|slotted/);
    expect(writer.capture().interaction).toBeUndefined();
    expect(createPageCapture().labelText(host)).toBe('');
    const direct = host.lastChild!;
    const range = document.createRange();
    range.selectNodeContents(direct);
    const selection = document.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
    document.dispatchEvent(new Event('selectionchange'));
    expect(writer.capture().interaction).toBeUndefined();
    region.removeAttribute('data-ui-lens-exclude');
    region.setAttribute('data-ui-lens-exclude-value', '');
    expect(writer.captureForModel().content).not.toContain('Slotted value');
    expect(writer.capture().targets).toEqual([]);
  } finally {
    writer.stop();
    hit.mockRestore();
  }
});

test('write policy requires an allowed, current target and validates it again after confirmation', async () => {
  const field = document.createElement('select');
  field.innerHTML =
    '<option value="draft">Draft</option><option value="open">Open</option>';
  document.body.append(field);
  field.getBoundingClientRect = element('#target').getBoundingClientRect.bind(
    element('#target')
  );
  const hit = spyOn(document, 'elementFromPoint').mockReturnValue(field);
  const request = {
    action: 'select' as const,
    ref: 'e1',
    revision: '',
    value: 'open',
  };
  const root = document.body;
  let approved = false;
  const writer = createUILens({
    interaction: {
      mode: 'confirm',
      root,
      actions: ['select'],
      confirm: () => Promise.resolve(approved),
    },
  });
  try {
    expect(await client.act(request)).toEqual({ status: 'readonly' });
    const full = writer.capture();
    expect(full.targets?.[0]?.ref).toBe('e1');
    expect(JSON.stringify(full)).not.toContain('"targets":');
    const model = writer.captureForModel();
    expect(model.content).toContain('[e1] select');
    request.revision = model.revision;
    expect(await writer.act(request)).toEqual({ status: 'denied' });
    expect(field.value).toBe('draft');
    approved = true;
    expect(await writer.act(request)).toEqual({ status: 'dispatched' });
    expect(field.value).toBe('open');
    expect(await writer.act(request)).toEqual({ status: 'stale_target' });
    request.revision = writer.capture().revision;
    field.setAttribute('data-ui-lens-readonly', '');
    expect(await writer.act(request)).toEqual({ status: 'stale_target' });
    expect(writer.capture().content).not.toMatch(/\[e\d+\]/);
  } finally {
    writer.stop();
    hit.mockRestore();
  }
});

test('select actions expose only safe, dispatchable choices', async () => {
  const field = document.createElement('select');
  field.innerHTML =
    '<option value="public">Public choice</option><option value="same" data-ui-lens-exclude>Private choice</option><option value="same">Duplicate</option>';
  const mixed = document.createElement('option');
  mixed.append('Visible ');
  const privateSpan = document.createElement('span');
  privateSpan.setAttribute('data-ui-lens-exclude', '');
  privateSpan.textContent = 'Private detail';
  mixed.append(privateSpan);
  field.add(mixed);
  field.selectedIndex = 3;
  element('main').append(field);
  field.getBoundingClientRect = () => new DOMRect(10, 10, 100, 40);
  const hit = spyOn(document, 'elementFromPoint').mockReturnValue(field);
  const writer = createUILens({
    interaction: { mode: 'allow', root: document.body, actions: ['select'] },
  });
  try {
    const snapshot = writer.capture();
    expect(snapshot.content).not.toMatch(/Private choice|Private detail/);
    expect(snapshot.targets?.[0]?.choices).toEqual([
      { label: 'Public choice', value: 'public' },
    ]);
    expect(
      await writer.act({
        revision: snapshot.revision,
        ref: 'e1',
        action: 'select',
        value: 'same',
      })
    ).toEqual({ status: 'unsupported' });
    expect(field.selectedIndex).toBe(3);
    mixed.value = 'mixed';
    expect(writer.capture().targets?.[0]?.choices).toContainEqual({
      label: 'Visible ',
      value: 'mixed',
    });
  } finally {
    hit.mockRestore();
    writer.stop();
  }
});

test('compact budget includes selection and truncation notice, without changing detailed capture', () => {
  const long = element('#text');
  long.textContent = 'Customer ' + '商品 '.repeat(250);
  const limited = createUILens({ maxTokens: 128 });
  limited.start();
  try {
    select('#text', 0, 8);
    const content = limited.captureForModel().content;
    expect(content).toContain('Selected "Customer"');
    expect(content).toContain('[truncated]');
    expect(new TextEncoder().encode(content).length).toBeLessThanOrEqual(128);
    expect(limited.capture().content.length).toBeGreaterThan(128);
    const rewritten = limited.captureForModel(
      undefined,
      () => 'mapped content'
    );
    expect(rewritten.content).toContain('mapped content');
    const rewrittenLong = limited.captureForModel(undefined, () =>
      'x'.repeat(150)
    );
    expect(rewrittenLong.content.length).toBeLessThanOrEqual(128);
    expect(rewrittenLong.content).toEndWith('[truncated]');
    expect(() => createUILens({ maxTokens: 0 })).toThrow(RangeError);
  } finally {
    limited.stop();
  }
});

test('renders unlabeled board columns, plain cards and their own actions in both formats', () => {
  document.body.innerHTML = `<main><h1>Dispatch</h1><div style="display:grid">
    <div><span>Waiting</span><div>
      <div><button>Assign</button><p>North route</p></div>
      <article><p>South route</p><button>Cancel</button></article>
    </div></div>
    <div><span>Active</span><div><p>No routes</p></div></div>
  </div></main>`;
  for (const el of document.querySelectorAll('*'))
    el.getBoundingClientRect = () => new DOMRect(10, 10, 100, 40);
  for (const content of [
    client.captureForModel().content,
    client.capture().content,
  ])
    expect(content).toMatch(
      /## Waiting\n- North route\n {2}- button: Assign\n- South route\n {2}- button: Cancel\n#+ Active\nNo routes/
    );
});

test('keeps explicit names, definition terms, table headers and unlabeled values distinct', () => {
  document.body.innerHTML = `<main><article>
    <span aria-label="Alex Rivera">AR</span><span id="due">Due date</span>
    <span aria-labelledby="due">Jul 18</span><span>$400</span>
    <dl><dt>Priority</dt><dd>High</dd><dd>Urgent</dd>
    <dt data-ui-lens-exclude>Secret term</dt><dd>Other</dd></dl>
    <table><tr><th>Count</th></tr><tr><td aria-label="Available">7</td></tr></table>
    <input title="Destination" value="Paris">
  </article></main>`;
  for (const el of document.querySelectorAll('*'))
    el.getBoundingClientRect = () => new DOMRect(10, 10, 100, 40);
  for (const content of [
    client.captureForModel().content,
    client.capture().content,
  ]) {
    for (const value of [
      'Alex Rivera: AR',
      'Due date: Jul 18',
      '$400',
      'Priority: High',
      'Priority: Urgent',
      'Count',
      'Available: 7',
      'Destination',
      'Paris',
    ])
      expect(content).toContain(value);
    expect(content).not.toMatch(/Secret term|Priority: Other|Amount:|Price:/);
  }
});

test('only dispatches a drop when the marked destination accepts the drag', async () => {
  document.body.innerHTML =
    '<aside id="status">Idle</aside><main><div id="card" draggable="true"><p>Card A</p></div><div id="lane" data-ui-lens-dropzone="Ready"></div></main>';
  const card = element('#card');
  const lane = element('#lane');
  const status = element('#status');
  for (const el of [
    document.body,
    ...document.querySelectorAll('main, #card, #card p'),
  ])
    el.getBoundingClientRect = () => new DOMRect(0, 0, 100, 50);
  lane.getBoundingClientRect = () => new DOMRect(200, 0, 100, 50);
  const hit = spyOn(document, 'elementFromPoint').mockImplementation((x) =>
    x < 100 ? card : lane
  );
  let accepted = false;
  let drops = 0;
  let changeDestination = false;
  const dragEvents: string[] = [];
  card.addEventListener('dragstart', () => {
    dragEvents.push('dragstart');
    card.classList.add('dragging');
  });
  card.addEventListener('dragend', () => {
    dragEvents.push('dragend');
    card.classList.remove('dragging');
  });
  lane.addEventListener('dragenter', () => {
    lane.classList.add('drag-over');
  });
  lane.addEventListener('dragover', (event: Event) => {
    if (accepted) event.preventDefault();
    if (changeDestination) lane.setAttribute('data-destination-id', 'replaced');
  });
  lane.addEventListener('drop', () => {
    drops++;
  });
  let updateDuringConfirmation = () => {
    status.textContent = status.textContent === 'Idle' ? 'Updated' : 'Idle';
  };
  const writer = createUILens({
    interaction: {
      mode: 'confirm',
      root: document.body,
      actions: ['drag'],
      confirm: () => {
        updateDuringConfirmation();
        return Promise.resolve(true);
      },
    },
  });
  try {
    const drag = async () => {
      const capture = writer.capture();
      expect(capture.content).toContain('[e1] drag Card A');
      expect(capture.content).toContain('[e2] drop Ready');
      return writer.act({
        revision: capture.revision,
        action: 'drag',
        ref: 'e1',
        destinationRef: 'e2',
      });
    };
    expect(await drag()).toEqual({ status: 'unsupported' });
    expect(drops).toBe(0);
    accepted = true;
    expect(await drag()).toEqual({ status: 'dispatched' });
    expect(drops).toBe(1);
    expect(dragEvents).toEqual([
      'dragstart',
      'dragend',
      'dragstart',
      'dragend',
    ]);

    changeDestination = true;
    expect(await drag()).toEqual({ status: 'stale_target' });
    expect(drops).toBe(1);
    expect(dragEvents.at(-1)).toBe('dragend');

    updateDuringConfirmation = () => {
      card.setAttribute('data-card-id', 'recycled-card');
    };
    expect(await drag()).toEqual({ status: 'stale_target' });
    expect(drops).toBe(1);
  } finally {
    writer.stop();
    hit.mockRestore();
  }
});

test('includes an opted-in chart table from a closed disclosure and preserves exclusions', () => {
  document.body.innerHTML = `<main>
    <figure><figcaption>Conversion funnel</figcaption><details><summary>View data</summary>
      <table data-ui-lens-chart-data>
        <tr><th>Stage</th><th>Contacts</th></tr>
        <tr><th>Leads</th><td>9</td></tr>
        <tr><th>Customers</th><td data-ui-lens-exclude>hidden value</td></tr>
      </table>
    </details></figure>
    <details><summary>Internal detail</summary><p>Unmarked data</p></details>
    <svg><title>Delivery route</title><desc>Warehouse to store</desc></svg>
  </main>`;
  for (const el of document.querySelectorAll(
    'main, figure, figcaption, details, summary, svg'
  ))
    el.getBoundingClientRect = () => new DOMRect(10, 10, 100, 40);
  const { content } = client.captureForModel();
  expect(content).toContain('# Chart: Conversion funnel');
  expect(content).toContain('|Stage|Contacts|');
  expect(content).toContain('|Leads|9|');
  expect(content).toContain('|Customers|\\[excluded\\]|');
  expect(content).toContain('Graphic: Delivery route');
  expect(content).toContain('Warehouse to store');
  expect(content).not.toMatch(/hidden value|Unmarked data/);
});
