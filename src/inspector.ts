import type { PageSnapshot } from './types';

export function mountInspector(
  preview: () => { snapshot: PageSnapshot; markdown: string }
) {
  const host = document.createElement('div');
  host.setAttribute('data-ui-lens-ignore', '');
  const shadow = host.attachShadow({ mode: 'open' });
  const style = document.createElement('style');
  style.textContent = `
    :host { all: initial; }
    button, select, dialog { font: 14px/1.45 system-ui, sans-serif; color: #17202a; }
    button, select { border: 1px solid #9aa9b6; border-radius: 5px; background: white; padding: 6px 10px; max-width: 100%; }
    button { cursor: pointer; }
    #launcher { position: fixed; bottom: 12px; left: 12px; z-index: 2147483647; background: #17202a; color: white; }
    dialog { width: min(720px, 90vw); max-height: 85vh; box-sizing: border-box; border: 1px solid #8695a2; border-radius: 10px; background: white; padding: 16px; }
    dialog::backdrop { background: rgb(15 23 42 / .45); }
    header, section { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
    header { justify-content: space-between; margin-bottom: 12px; }
    select { min-width: 0; }
    pre { white-space: pre-wrap; overflow-wrap: anywhere; overflow: auto; max-height: 48vh; padding: 12px; background: #f2f5f7; font: 13px/1.5 ui-monospace, monospace; }
  `;
  const launcher = document.createElement('button');
  launcher.id = 'launcher';
  launcher.textContent = 'UI Lens';
  launcher.setAttribute('aria-haspopup', 'dialog');
  const dialog = document.createElement('dialog');
  dialog.setAttribute('aria-label', 'Page context');
  const header = document.createElement('header');
  const heading = document.createElement('strong');
  heading.textContent = 'Page context';
  const close = document.createElement('button');
  close.textContent = 'Close';
  close.onclick = () => dialog.close();
  header.append(heading, close);
  const controls = document.createElement('section');
  const history = document.createElement('select');
  history.setAttribute('aria-label', 'Capture history');
  const view = document.createElement('select');
  view.setAttribute('aria-label', 'View');
  for (const label of ['Markdown', 'Interaction']) view.add(new Option(label));
  const refresh = document.createElement('button');
  refresh.textContent = 'Preview current page';
  const output = document.createElement('pre');
  output.tabIndex = 0;
  controls.append(history, view, refresh);
  dialog.append(header, controls, output);
  shadow.append(style, launcher, dialog);
  document.body.append(host);

  const entries: {
    markdown: string;
    interaction: string;
  }[] = [];
  function render() {
    const entry = entries[history.selectedIndex];
    if (entry)
      output.textContent =
        view.value === 'Interaction' ? entry.interaction : entry.markdown;
  }
  function record(source: string, snapshot: PageSnapshot, markdown: string) {
    const url = new URL(snapshot.url, location.href);
    entries.unshift({
      markdown,
      interaction: JSON.stringify(snapshot.interaction ?? {}, null, 2),
    });
    history.add(
      new Option(
        `${url.pathname} · ${source} · ${new Date(snapshot.capturedAt).toLocaleTimeString()}`
      ),
      0
    );
    if (entries.length > 20) {
      entries.pop();
      history.remove(20);
    }
    history.selectedIndex = 0;
    render();
  }
  function capturePreview() {
    const { snapshot, markdown } = preview();
    record('preview', snapshot, markdown);
  }
  launcher.onclick = () => {
    capturePreview();
    dialog.showModal();
  };
  refresh.onclick = () => {
    // Restore host-page hit testing while collecting visible action targets.
    dialog.close();
    try {
      capturePreview();
    } finally {
      dialog.showModal();
      refresh.focus();
    }
  };
  history.onchange = view.onchange = render;
  return { record, remove: () => host.remove() };
}
