// From an installed app, import from '@opa-ai/ui-lens'.
import { createUILens } from '../dist/index.js';

const app = document.querySelector('#app');
const result = document.querySelector('#result');
const markdown = document.querySelector('#markdown');
const buttons = [...document.querySelectorAll('[data-demo]')];

export const lens = createUILens({
  inspectDetails: true,
  showActionCursor: true,
  interaction: {
    mode: 'confirm',
    root: app,
    actions: ['fill', 'drag', 'scroll'],
    confirm: async ({ action, label, value, destination, direction }) => {
      const details = [value, destination?.label, direction]
        .filter(Boolean)
        .join(' ');
      return window.confirm(
        `Allow ${action} on ${label}${details ? ` (${details})` : ''}?`
      );
    },
  },
});
lens.start();
window.addEventListener('pagehide', () => lens.stop());
window.addEventListener('pageshow', () => lens.start());

function readPage() {
  const { content } = lens.captureForModel(app);
  markdown.textContent = content;
  return 'Page captured.';
}

async function readTooltip() {
  const { revision, detailRefs } = lens.capture(app);
  if (!detailRefs?.length) return 'Pickup tooltip is outside the visible page.';

  const details = await lens.inspectPageDetails({ revision, refs: detailRefs });
  const tooltip = details.items[0];
  return (
    tooltip?.text ?? `Tooltip result: ${tooltip?.status ?? details.status}.`
  );
}

// These buttons simulate model requests. The demo selects known controls using
// host-only metadata. A model would choose its refs from the fresh Markdown.
async function actOnPage(action) {
  const { revision, targets = [] } = lens.capture(app);
  const find = (kind, label) =>
    targets.find((target) => target.action === kind && target.label === label);

  let request;
  if (action === 'fill') {
    const field = find('fill', 'Cartons');
    if (field) request = { action, ref: field.ref, value: '8' };
  } else if (action === 'drag') {
    const shipment = find('drag', 'Shipment 1042');
    const destination = find('drop', 'Ready to ship');
    if (shipment && destination)
      request = { action, ref: shipment.ref, destinationRef: destination.ref };
  } else {
    const log = find('scroll', 'Delivery log entries');
    if (log?.scrollDirections?.includes('down'))
      request = { action, ref: log.ref, direction: 'down' };
  }

  if (!request) return 'The requested control or direction is unavailable.';
  const outcome = await lens.act({ revision, ...request });
  readPage();
  return `Action result: ${outcome.status}.`;
}

// Native HTML drag handlers own the business behavior.
const shipment = document.querySelector('#shipment');
const ready = document.querySelector('#ready');
shipment.addEventListener('dragstart', (event) => {
  event.dataTransfer.setData('text/plain', shipment.id);
});
ready.addEventListener('dragover', (event) => event.preventDefault());
ready.addEventListener('drop', (event) => {
  event.preventDefault();
  if (event.dataTransfer.getData('text/plain') === shipment.id)
    ready.append(shipment);
});

export function startStandaloneDemo() {
  document.querySelector('#local-controls').hidden = false;
  for (const button of buttons) {
    button.addEventListener('click', async () => {
      const action = button.dataset.demo;
      for (const control of buttons) control.disabled = true;
      result.textContent = 'Working…';
      try {
        result.textContent =
          action === 'read'
            ? readPage()
            : action === 'tooltip'
              ? await readTooltip()
              : await actOnPage(action);
      } finally {
        for (const control of buttons) control.disabled = false;
      }
    });
  }
  readPage();
}
