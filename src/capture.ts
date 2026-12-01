import type {
  ActionTarget,
  ActionTargetHint,
  PageContextOptions,
  PageSnapshot,
} from './types';
import { scrollOverflow } from './scroll';
import { createSnapshotId } from './uuid';

export const PAGE_CONTEXT_FIELDS =
  'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"], [role="combobox"], [role="searchbox"]';

/** Built-in value exclusions. Screenshot integrations can reuse this selector for pixel masks. */
export const SENSITIVE_FIELD_SELECTOR = [
  'input[type="password" i]',
  'input[type="hidden" i]',
  'input[type="file" i]',
  ...[
    'current-password',
    'new-password',
    'one-time-code',
    'cc-name',
    'cc-given-name',
    'cc-additional-name',
    'cc-family-name',
    'cc-number',
    'cc-exp',
    'cc-exp-month',
    'cc-exp-year',
    'cc-csc',
    'cc-type',
  ].map((token) => `[autocomplete~="${token}" i]`),
].join(', ');

/** DOM containment including the open shadow trees of a scoped app. */
export function inCaptureScope(node: Node, scope?: Element): boolean {
  if (!scope || scope.contains(node)) return true;
  const root = node.getRootNode();
  return root instanceof ShadowRoot && inCaptureScope(root.host, scope);
}

// A projected light-DOM descendant inherits exclusions from both its original
// ancestors and the slot tree. The shadow host can itself be assigned to a slot.
function shadowBoundary(element: Element): Element | undefined {
  for (let node: Element | null = element; node; node = node.parentElement)
    if (node.assignedSlot) return node.assignedSlot;
  const root = element.getRootNode();
  if (root instanceof ShadowRoot) return root.host;
}

export function createPageCapture(options: PageContextOptions = {}) {
  const ignoreSelector = [
    '[data-ui-lens-ignore]',
    ...(options.ignoreSelectors ?? []),
  ].join(', ');
  const valueSelector = [
    '[data-ui-lens-exclude-value]',
    SENSITIVE_FIELD_SELECTOR,
    ...(options.excludeValueSelectors ?? []),
  ].join(', ');
  const PAGE_CONTEXT_EXCLUDE = [
    '[data-ui-lens-exclude]',
    'script',
    'style',
    'noscript',
    'template',
    'iframe',
    'object',
    'embed',
    '[hidden]',
    '[inert]',
    '[aria-hidden="true"]',
    ignoreSelector,
    ...(options.excludeSelectors ?? []),
  ].join(', ');
  function concealedByDisclosure(
    element: Element,
    chartDisclosure?: Element | null
  ): boolean {
    let details = element.parentElement?.closest('details:not([open])');
    while (details) {
      if (
        details !== chartDisclosure &&
        !details.querySelector(':scope > summary')?.contains(element)
      )
        return true;
      details = details.parentElement?.closest('details:not([open])');
    }
    return false;
  }

  function isPrivateElement(
    element: Element,
    chartDisclosure?: Element | null
  ): boolean {
    const enclosingField = element.parentElement?.closest(PAGE_CONTEXT_FIELDS);
    if (
      element.closest(PAGE_CONTEXT_EXCLUDE) ||
      (enclosingField && isPageValueExcluded(enclosingField)) ||
      concealedByDisclosure(element, chartDisclosure)
    )
      return true;
    // Open shadow trees inherit the privacy boundary of their host.
    const boundary = shadowBoundary(element);
    return Boolean(boundary && isPrivateElement(boundary, chartDisclosure));
  }

  function isSlottedTextExcluded(node: Node): boolean {
    const slot = node instanceof Text && node.assignedSlot;
    return Boolean(
      slot && (isPrivateElement(slot) || isPageValueExcluded(slot))
    );
  }

  function pageLabelText(element: Element, limit = Infinity): string {
    if (
      isPrivateElement(element) ||
      (element.closest(PAGE_CONTEXT_FIELDS) && isPageValueExcluded(element))
    )
      return '';
    // Evaluate host selectors on the live DOM. A detached clone loses ancestors
    // used by selectors such as ".billing .private".
    const walker = element.ownerDocument.createTreeWalker(
      element,
      NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT,
      {
        acceptNode(node) {
          if (!(node instanceof Element))
            return isSlottedTextExcluded(node)
              ? NodeFilter.FILTER_REJECT
              : NodeFilter.FILTER_ACCEPT;
          return isPrivateElement(node) || node.matches(PAGE_CONTEXT_FIELDS)
            ? NodeFilter.FILTER_REJECT
            : NodeFilter.FILTER_SKIP;
        },
      }
    );
    let text = '';
    for (
      let node = walker.nextNode();
      node && text.length < limit;
      node = walker.nextNode()
    )
      text += node.textContent?.slice(0, limit - text.length) ?? '';
    return text;
  }

  function explicitName(element: Element, scope?: Element): string {
    const root = element.getRootNode();
    const labelled = element
      .getAttribute('aria-labelledby')
      ?.split(/\s+/)
      .map((id) => {
        const target = (
          root instanceof ShadowRoot ? root : element.ownerDocument
        ).getElementById(id);
        return target &&
          inCaptureScope(target, scope) &&
          !isPrivateElement(target) &&
          !isPageValueExcluded(target)
          ? pageLabelText(target)
          : '';
      })
      .join(' ');
    return (labelled?.trim() || element.getAttribute('aria-label') || '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 160);
  }

  function label(element: Element, scope?: Element): string {
    const labels =
      element instanceof HTMLInputElement ||
      element instanceof HTMLTextAreaElement ||
      element instanceof HTMLSelectElement
        ? element.labels
        : null;
    return (
      explicitName(element, scope) ||
      Array.from(labels ?? [])
        .filter((el) => inCaptureScope(el, scope) && !isPrivateElement(el))
        .map((el) => pageLabelText(el))
        .join(' ') ||
      element.getAttribute('title') ||
      element.getAttribute('placeholder') ||
      element.getAttribute('name') ||
      element.tagName.toLowerCase()
    )
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 160);
  }

  /** A value-only exclusion applies to this field and fields inside a marked container. */
  function isPageValueExcluded(element: Element): boolean {
    if (element.closest(valueSelector)) return true;
    const boundary = shadowBoundary(element);
    return Boolean(boundary && isPageValueExcluded(boundary));
  }

  /** Read live properties rather than stale HTML value attributes. */
  function readPageElementValue(element: Element): string {
    if (isPrivateElement(element) || isPageValueExcluded(element))
      return '[value excluded]';
    if (element instanceof HTMLInputElement) {
      if (['checkbox', 'radio'].includes(element.type))
        return element.checked ? 'checked' : 'unchecked';
      return element.value;
    }
    if (element instanceof HTMLTextAreaElement) return element.value;
    if (element instanceof HTMLSelectElement)
      return Array.from(element.options)
        .filter(
          (option) =>
            option.selected &&
            !isPrivateElement(option) &&
            !isPageValueExcluded(option)
        )
        .map((option) => option.getAttribute('label') || pageLabelText(option))
        .join(', ');
    if (element.hasAttribute('aria-valuetext'))
      return element.getAttribute('aria-valuetext') ?? '';
    if (element.hasAttribute('aria-valuenow'))
      return element.getAttribute('aria-valuenow') ?? '';
    return pageLabelText(element);
  }

  interface PageNode {
    kind: string;
    text: string;
    states: string[];
    children: PageNode[];
    position?: string;
    level?: number;
    value?: string;
    target?: ActionTarget;
    dropRegion?: Element;
    focused?: boolean;
  }

  function markdownText(text: string): string {
    return text
      .replace(/\\/g, '\\\\')
      .replace(/([`*_[\]<>|#])/g, '\\$1')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function viewportPosition(rect: DOMRect): string {
    const percent = (value: number, extent: number) =>
      Math.round(
        Math.max(0, Math.min(100, (value / Math.max(1, extent)) * 100))
      );
    return `x ${percent(rect.left, window.innerWidth)}–${percent(rect.right, window.innerWidth)}%, y ${percent(rect.top, window.innerHeight)}–${percent(rect.bottom, window.innerHeight)}%`;
  }

  /** Bounded Markdown document derived from DOM semantics and viewport geometry. */
  function capture(
    root: Element = document.body,
    focus?: Element,
    compact = false,
    register?: (
      el: Element,
      hint?: ActionTargetHint
    ) => ActionTarget | undefined,
    revision = createSnapshotId()
  ): PageSnapshot {
    let visited = 0;
    let textSize = 0;
    let truncated = false;
    let chartLimited = false;
    let chartTable:
      | { disclosure: Element | null; rows: number; limited: boolean }
      | undefined;
    const isTruncated = (): boolean => truncated;
    const started = performance.now();
    const seen = new Set<Element>();
    const terms = new WeakMap<Element, PageNode>();
    const scrollTargets: { target: ActionTarget; position: string }[] = [];
    const makeNode = (
      kind: string,
      text = '',
      children: PageNode[] = []
    ): PageNode => ({ kind, text, children, states: [] });
    const hasDraggable = (node: PageNode): boolean =>
      node.target?.action === 'drag' || node.children.some(hasDraggable);
    const walk = (
      element: Element,
      depth: number,
      columnSlot = false,
      columnBody = false
    ): PageNode[] => {
      if (isTruncated() || chartTable?.limited || seen.has(element)) return [];
      seen.add(element);
      if (
        ++visited > 3000 ||
        depth > 40 ||
        performance.now() - started > 60 ||
        textSize > 12000
      ) {
        truncated = true;
        return [];
      }
      const cellKind = element.matches('th, [role="columnheader"]')
        ? 'columnheader'
        : element.matches('td, [role="cell"], [role="gridcell"]')
          ? 'cell'
          : null;
      if (
        isPrivateElement(element, chartTable?.disclosure) ||
        (chartTable && isPageValueExcluded(element))
      )
        return cellKind ? [makeNode(cellKind, '[excluded]')] : [];
      const style = getComputedStyle(element);
      if (style.display === 'none' || style.contentVisibility === 'hidden')
        return [];
      const rect = element.getBoundingClientRect();
      const visible =
        style.visibility !== 'hidden' &&
        (chartTable ||
          (rect.width > 0 &&
            rect.height > 0 &&
            rect.bottom > 0 &&
            rect.right > 0 &&
            rect.top < window.innerHeight &&
            rect.left < window.innerWidth));
      const tag = element.tagName.toLowerCase();
      const role = element.getAttribute('role');
      const controls = chartTable ? undefined : register;
      if (
        chartTable &&
        (tag === 'tr' || role === 'row') &&
        ++chartTable.rows > 24
      ) {
        chartTable.limited = true;
        return [];
      }
      if (tag === 'img' && visible) {
        const name =
          explicitName(element, root) || element.getAttribute('alt')?.trim();
        return name ? [makeNode('graphic', name.slice(0, 160))] : [];
      }

      let figureTitle = '';
      const caption =
        tag === 'figure' && element.querySelector(':scope > figcaption');
      if (tag === 'figure' && visible && !chartTable) {
        figureTitle =
          explicitName(element, root) ||
          (caption && !isPrivateElement(caption)
            ? pageLabelText(caption).trim().slice(0, 160)
            : '');
        const dataTable = element.querySelector(
          ':scope > table[data-ui-lens-chart-data], :scope > details > table[data-ui-lens-chart-data]'
        );
        if (dataTable) {
          const data = {
            disclosure: dataTable.closest('details'),
            rows: 0,
            limited: false,
          };
          chartTable = data;
          let chart: PageNode[];
          try {
            chart = walk(dataTable, depth + 1);
          } finally {
            chartTable = undefined;
          }
          if (
            chart.some((node) => node.kind === 'table' && node.children.length)
          ) {
            if (data.limited) {
              chartLimited = true;
              chart.push(makeNode('status', 'Additional chart rows omitted.'));
            }
            return [makeNode('chart', figureTitle, chart)];
          }
        }
      }
      const states = [
        'aria-invalid',
        'aria-expanded',
        'aria-checked',
        'aria-selected',
        'aria-pressed',
        'aria-disabled',
      ]
        .filter((key) => element.hasAttribute(key))
        .map((key) => `${key.slice(5)}=${element.getAttribute(key)}`);
      if (element.matches(':disabled')) states.push('disabled');
      if (element.matches(PAGE_CONTEXT_FIELDS)) {
        if (!visible) return [];
        if (
          !isPageValueExcluded(element) &&
          element instanceof HTMLInputElement &&
          ['checkbox', 'radio'].includes(element.type)
        )
          states.push(element.checked ? 'checked' : 'unchecked');
        const node = makeNode('field', label(element, root));
        node.target = controls?.(element);
        node.value = readPageElementValue(element);
        textSize += node.value.length;
        node.states = isPageValueExcluded(element)
          ? states.filter(
              (state) => !/^(checked|selected|pressed)=/.test(state)
            )
          : states;
        node.position = viewportPosition(rect);
        return [node];
      }
      if (
        controls &&
        visible &&
        scrollTargets.length < 8 &&
        (element !== document.scrollingElement || element === document.body) &&
        (element === document.body ||
          scrollOverflow(style.overflowY) ||
          scrollOverflow(style.overflowX))
      ) {
        const label =
          explicitName(element, root) ||
          (element === document.body || element === document.scrollingElement
            ? 'Page'
            : tag === 'main' || role === 'main'
              ? 'Main content'
              : 'Scrollable region');
        const target = controls(element, { action: 'scroll', label });
        if (target)
          scrollTargets.push({ target, position: viewportPosition(rect) });
      }
      const children: PageNode[] = [];
      const horizontalLayout =
        style.display.includes('grid') ||
        (style.display.includes('flex') &&
          !style.flexDirection.startsWith('column'));
      let headerEnd = 0;
      const childrenToRead = element.matches('details:not([open])')
        ? Array.from(element.children).filter(
            (child) => child === element.querySelector(':scope > summary')
          )
        : element.childNodes;
      for (const child of childrenToRead) {
        if (isTruncated() || chartTable?.limited) break;
        if (child instanceof Element) {
          if (
            (child === caption && figureTitle) ||
            (tag === 'svg' && child.matches('title, desc'))
          )
            continue;
          const parts = walk(
            child,
            depth + 1,
            horizontalLayout,
            (columnSlot || tag === 'section' || role === 'region') &&
              child !== element.firstElementChild
          );
          // Plain div cards have no native role. Use their shared container
          // and visible title/control boundaries rather than class names.
          if (
            columnBody &&
            child.matches('div:not([role])') &&
            parts.some((part) =>
              ['heading', 'paragraph'].includes(part.kind)
            ) &&
            parts.some((part) => ['button', 'link'].includes(part.kind)) &&
            parts.every((part) =>
              [
                'text',
                'paragraph',
                'heading',
                'button',
                'link',
                'field',
              ].includes(part.kind)
            )
          )
            children.push(makeNode('card', '', parts));
          else children.push(...parts);
          if (child === element.firstElementChild) headerEnd = children.length;
        } else if (
          visible &&
          child.nodeType === Node.TEXT_NODE &&
          !isSlottedTextExcluded(child)
        ) {
          const text = child.textContent?.replace(/\s+/g, ' ').trim();
          if (text) {
            textSize += text.length;
            children.push(makeNode('text', text));
          }
        }
      }
      if (element.shadowRoot && !isTruncated())
        for (const child of element.shadowRoot.children)
          children.push(...walk(child, depth + 1));
      if (children.some((child) => child.kind === 'paired-term')) {
        for (let index = children.length - 1; index >= 0; index--)
          if (children[index].kind === 'paired-term') children.splice(index, 1);
      }
      if (!visible)
        return cellKind ? [makeNode(cellKind, '[outside viewport]')] : children;
      // Promote sibling wrappers only when at least one contains a recognizable
      // collection. This also preserves visible empty columns in the same layout.
      if (horizontalLayout && children.some((node) => node.kind === 'column')) {
        const hasDragLanes =
          controls &&
          children.some(
            (child) =>
              child.kind === 'column' && child.dropRegion && hasDraggable(child)
          );
        for (const child of children) {
          if (child.kind === 'possible-column') child.kind = 'column';
          if (hasDragLanes && child.dropRegion) {
            const header = child.children[0];
            const label = header.children[0];
            const headerText =
              label.text || label.children.map((node) => node.text).join(' ');
            if (headerText)
              child.target = controls?.(child.dropRegion, {
                action: 'drop',
                label: headerText,
              });
          }
        }
      }
      if (tag === 'figure') return [makeNode('figure', figureTitle, children)];
      if (tag === 'svg') {
        const graphicText = (selector: string) => {
          const part = element.querySelector(selector);
          return part && !isPrivateElement(part)
            ? pageLabelText(part).trim().slice(0, 240)
            : '';
        };
        const name =
          explicitName(element, root) || graphicText(':scope > title');
        const description = graphicText(':scope > desc');
        if (description && description !== name)
          children.unshift(makeNode('paragraph', description));
        return name || children.length
          ? [makeNode('graphic', name, children)]
          : [];
      }
      const heading = /^h[1-6]$/.test(tag) || role === 'heading';
      const kind = heading
        ? 'heading'
        : role === 'dialog' || tag === 'dialog'
          ? 'dialog'
          : role === 'main' || tag === 'main'
            ? 'main'
            : role === 'complementary' || tag === 'aside'
              ? 'sidebar'
              : role === 'navigation' || tag === 'nav'
                ? 'navigation'
                : role === 'banner' || tag === 'header'
                  ? 'header'
                  : role === 'contentinfo' || tag === 'footer'
                    ? 'footer'
                    : role === 'table' || role === 'grid' || tag === 'table'
                      ? 'table'
                      : role === 'row' || tag === 'tr'
                        ? 'row'
                        : role === 'columnheader' || tag === 'th'
                          ? 'columnheader'
                          : role === 'cell' ||
                              role === 'gridcell' ||
                              tag === 'td'
                            ? 'cell'
                            : role === 'button' || tag === 'button'
                              ? 'button'
                              : role === 'link' || tag === 'a'
                                ? 'link'
                                : role === 'alert' || role === 'status'
                                  ? role
                                  : tag === 'ul' || tag === 'ol'
                                    ? 'list'
                                    : tag === 'li'
                                      ? 'item'
                                      : tag === 'p'
                                        ? 'paragraph'
                                        : tag === 'form'
                                          ? 'form'
                                          : tag === 'section' &&
                                              element.hasAttribute('aria-label')
                                            ? 'section'
                                            : tag === 'canvas' ||
                                                tag === 'video'
                                              ? 'unavailable'
                                              : '';
      if (
        (columnSlot || tag === 'section' || role === 'region') &&
        headerEnd > 0 &&
        headerEnd < children.length &&
        element.matches('div, section, [role="region"], [role="group"]')
      ) {
        const header = children.slice(0, headerEnd);
        const body = children.slice(headerEnd);
        if (
          header.every((node) =>
            ['text', 'heading', 'paragraph'].includes(node.kind)
          )
        ) {
          const collection = body.some((node) =>
            ['card', 'list', 'item'].includes(node.kind)
          );
          if (
            collection ||
            (columnSlot &&
              !kind &&
              body.every((node) => node.kind === 'paragraph'))
          ) {
            const column = makeNode(
              collection ? 'column' : 'possible-column',
              '',
              [makeNode('column-header', '', header), ...body]
            );
            const dropRegion = element.children[1];
            if (
              element.children.length === 2 &&
              !dropRegion.hasAttribute('data-ui-lens-dropzone')
            )
              column.dropRegion = dropRegion;
            return [column];
          }
        }
      }
      if (
        !kind &&
        element.matches(
          'article, [role="article"], [role="listitem"], [draggable="true"]'
        ) &&
        children.length
      ) {
        const card = makeNode('card', '', children);
        card.target = controls?.(element);
        return [card];
      }
      const dropLabel = element.getAttribute('data-ui-lens-dropzone');
      if (dropLabel !== null) {
        const target = controls?.(element, {
          action: 'drop',
          label: dropLabel,
        });
        if (target) {
          const marker = makeNode('drop', target.label);
          marker.target = target;
          children.unshift(marker);
        }
      }
      if (tag === 'label') {
        const fields = children.filter((child) => child.kind === 'field');
        const caption = children
          .filter((child) => child.kind === 'text')
          .map((child) => child.text)
          .join(' ');
        if (
          fields.length === 1 &&
          caption === fields[0].text &&
          children.every(
            (child) => child.kind === 'text' || child.kind === 'field'
          )
        )
          return fields;
      }
      // Pair only definitions with their own preceding visible terms. A
      // hidden or excluded term interrupts the association.
      if (tag === 'dt' && children.every((child) => child.kind === 'text')) {
        const term = makeNode(
          'text',
          children.map((child) => child.text).join(' ')
        );
        terms.set(element, term);
        return [term];
      }
      if (
        tag === 'dd' &&
        children.length &&
        children.every((child) => child.kind === 'text')
      ) {
        let previous = element.previousElementSibling;
        while (previous?.localName === 'dd')
          previous = previous.previousElementSibling;
        const names: PageNode[] = [];
        while (previous?.localName === 'dt') {
          const term = terms.get(previous);
          if (!term?.text) break;
          names.unshift(term);
          previous = previous.previousElementSibling;
        }
        if (names.length) {
          for (const term of names) term.kind = 'paired-term';
          return [
            makeNode(
              'paragraph',
              names.map((term) => term.text).join(' / ') +
                ': ' +
                children.map((child) => child.text).join(' ')
            ),
          ];
        }
      }
      // Keep both the visible value and its accessible name for textual
      // leaves. A name on a container must not replace its fields or actions.
      if (
        (!kind || kind === 'paragraph' || cellKind) &&
        (element.hasAttribute('aria-labelledby') ||
          element.hasAttribute('aria-label')) &&
        children.length &&
        children.every((child) => child.kind === 'text')
      ) {
        const name = explicitName(element, root);
        const value = children.map((child) => child.text).join(' ');
        const text = name && name !== value ? name + ': ' + value : value;
        const node = makeNode(cellKind || kind || 'text', text);
        if (cellKind && focus && element.contains(focus)) node.focused = true;
        return [node];
      }
      if (!kind && role === 'list') return [makeNode('list', '', children)];
      if (!kind) return children;
      const name =
        element.getAttribute('aria-label') ||
        (['button', 'link', 'dialog', 'form', 'section'].includes(kind) &&
        element.hasAttribute('aria-labelledby')
          ? label(element, root)
          : '');
      const node = makeNode(
        kind,
        kind === 'unavailable'
          ? [explicitName(element, root), `${tag} contents unavailable`]
              .filter(Boolean)
              .join(' · ')
          : name,
        children
      );
      node.states = states;
      if (kind === 'button' || kind === 'item')
        node.target = controls?.(element);
      if (cellKind && focus && element.contains(focus)) node.focused = true;
      if (heading)
        node.level = /^h[1-6]$/.test(tag)
          ? Number(tag.slice(1))
          : Number(element.getAttribute('aria-level')) || 2;
      if (
        [
          'main',
          'sidebar',
          'navigation',
          'header',
          'footer',
          'dialog',
          'table',
          'button',
          'form',
          'section',
        ].includes(kind)
      )
        node.position = viewportPosition(rect);
      return [node];
    };
    const nodes: PageNode[] = [];
    // Keep column meanings with a selected row even if the later table is trimmed.
    const row = focus?.closest('tr, [role="row"]');
    const table = row?.closest('table,[role="table"],[role="grid"]');
    if (
      row &&
      table &&
      (!compact || table.querySelectorAll('tr,[role=row]').length > 16) &&
      root.contains(row) &&
      !isPrivateElement(row)
    ) {
      const header = table
        .querySelector('thead tr, [role="columnheader"]')
        ?.closest('tr,[role="row"]');
      const rows =
        header && root.contains(header) && header !== row
          ? [header, row]
          : [row];
      nodes.push(
        makeNode('section', 'Interaction context', [
          makeNode(
            'table',
            '',
            rows.flatMap((el) => walk(el, 0))
          ),
        ])
      );
      seen.clear();
    }
    try {
      if (root === document.body) {
        const dialogs = Array.from(
          document.querySelectorAll(
            'dialog[open], [role="dialog"][aria-modal="true"]'
          )
        );
        for (const dialog of dialogs.reverse()) nodes.push(...walk(dialog, 0));
        const main = document.querySelector('main, [role="main"]');
        if (main) nodes.push(...walk(main, 0));
      }
      nodes.push(...walk(root, 0));
    } catch {
      truncated = true;
    }

    const lines: string[] = [];
    let outputSize = 0;
    let outputFull = false;
    const append = (line: string) => {
      if (outputFull || (compact && !line)) return;
      if (outputSize + line.length + 1 > 11900) {
        truncated = true;
        outputFull = true;
        lines.push(
          '\n> Additional page content omitted because of the capture limit.'
        );
        return;
      }
      outputSize += line.length + 1;
      lines.push(line);
    };
    const choices = (node: PageNode) =>
      node.target?.choices?.length
        ? ' (options: ' +
          node.target.choices
            .map(
              (option) =>
                `${markdownText(option.label)} = ${markdownText(JSON.stringify(option.value))}`
            )
            .join(', ') +
          ')'
        : '';
    const inline = (node: PageNode): string => {
      const prefix =
        (node.focused && compact ? '↳ ' : '') +
        (node.target ? `[${node.target.ref}] ${node.target.action} ` : '');

      if (node.kind === 'field')
        return `${prefix}${markdownText(node.text)}: ${markdownText(node.value ?? '') || '[empty]'}${node.states.length ? ` (${node.states.join('; ')})` : ''}${choices(node)}`;
      return (
        prefix +
        (markdownText(node.text) ||
          node.children.map(inline).filter(Boolean).join(' '))
      );
    };
    const rows = (node: PageNode): PageNode[] =>
      node.kind === 'row' ? [node] : node.children.flatMap(rows);
    const cells = (node: PageNode): PageNode[] =>
      ['cell', 'columnheader'].includes(node.kind)
        ? [node]
        : node.children.flatMap(cells);
    const render = (items: PageNode[], level: number) => {
      let text: string[] = [];
      const flushText = () => {
        if (text.length) {
          append(text.join(' '));
          append('');
          text = [];
        }
      };
      for (const node of items) {
        if (node.kind === 'text') {
          text.push(markdownText(node.text));
          continue;
        }
        flushText();
        const state = node.states.length ? ` (${node.states.join('; ')})` : '';
        if (compact && node.kind === 'main' && !node.text) {
          render(node.children, level);
          continue;
        }
        if (node.kind === 'chart' || node.kind === 'figure') {
          const label = node.kind === 'chart' ? 'Chart' : 'Figure';
          append(
            `${'#'.repeat(Math.min(6, level))} ${label}${node.text ? `: ${markdownText(node.text)}` : ''}`
          );
          append('');
          render(node.children, level + 1);
        } else if (node.kind === 'graphic') {
          if (node.text) append(`> Graphic: ${markdownText(node.text)}`);
          render(node.children, level);
        } else if (node.kind === 'column') {
          const [header, ...body] = node.children;
          append(
            `${'#'.repeat(Math.min(6, level + 1))} ${node.target ? `[${node.target.ref}] drop ` : ''}${header.children.map(inline).filter(Boolean).join(' · ')}`
          );
          render(body, level + 1);
        } else if (node.kind === 'drop') {
          append(`- ${inline(node)}`);
        } else if (node.kind === 'card' || node.kind === 'item') {
          const simple = node.children.every((child) =>
            [
              'text',
              'paragraph',
              'heading',
              'button',
              'link',
              'field',
            ].includes(child.kind)
          );
          if (!simple) {
            if (node.target)
              append(
                `- [${node.target.ref}] drag ${markdownText(node.target.label)}`
              );
            render(node.children, level);
            continue;
          }
          const details = node.children.filter(
            (child) => !['button', 'link', 'field'].includes(child.kind)
          );
          const controls = node.children.filter((child) =>
            ['button', 'link', 'field'].includes(child.kind)
          );
          const prefix = node.target ? `[${node.target.ref}] drag ` : '';
          if (details.length)
            append(`- ${prefix}${details.map(inline).join(' · ')}`);
          else if (node.target)
            append(`- ${prefix}${markdownText(node.target.label)}`);
          for (const control of controls) {
            const states =
              control.states.length && control.kind !== 'field'
                ? ` (${control.states.join('; ')})`
                : '';
            append(
              `${details.length ? '  ' : ''}- ${control.kind}: ${inline(control)}${states}`
            );
          }
        } else if (node.kind === 'heading') {
          append(
            `${'#'.repeat(Math.min(6, level + (node.level ?? 1) - 1))} ${inline(node)}`
          );
          append('');
        } else if (
          [
            'main',
            'sidebar',
            'navigation',
            'header',
            'footer',
            'dialog',
            'form',
            'section',
          ].includes(node.kind)
        ) {
          const names: Record<string, string> = {
            main: 'Main content',
            sidebar: 'Sidebar',
            navigation: 'Navigation',
            header: 'Header',
            footer: 'Footer',
            dialog: 'Dialog',
            form: 'Form',
            section: 'Section',
          };
          append(
            `${'#'.repeat(Math.min(6, level))} ${names[node.kind]}${node.text ? `: ${markdownText(node.text)}` : ''}${state}`
          );
          if (node.position && !compact)
            append(`> Position in viewport: ${node.position}.`);
          append('');
          render(node.children, Math.min(6, level + 1));
        } else if (node.kind === 'table') {
          const tableRows = rows(node).map((row) => cells(row));
          const header = tableRows[0];
          if (tableRows.length === 0 || header.length === 0) {
            render(node.children, level);
            continue;
          }
          if (node.position && !compact)
            append(`> Table position in viewport: ${node.position}.`);
          const hasHeader = header.some((cell) => cell.kind === 'columnheader');
          const columns = Math.max(...tableRows.map((row) => row.length));
          const formatRow = (values: string[]) =>
            compact ? `|${values.join('|')}|` : `| ${values.join(' | ')} |`;
          const rowLine = (row: PageNode[]) =>
            formatRow(
              Array.from({ length: columns }, (_, index) =>
                row[index] ? inline(row[index]) : ''
              )
            );
          append(
            hasHeader
              ? rowLine(header)
              : formatRow(
                  Array.from({ length: columns }, (_, i) => `Column ${i + 1}`)
                )
          );
          append(formatRow(Array<string>(columns).fill('---')));
          for (const row of hasHeader ? tableRows.slice(1) : tableRows)
            append(rowLine(row));
          append('');
        } else if (node.kind === 'button')
          append(
            compact
              ? `${inline(node) || 'Button'}${state}`
              : `- **${inline(node) || 'Unlabeled button'}** (button${!compact && node.position ? `; ${node.position}` : ''})${state}`
          );
        else if (node.kind === 'link')
          append(`- ${inline(node) || 'Unlabeled link'} (link)${state}`);
        else if (node.kind === 'field')
          append(
            compact
              ? `- ${inline(node)}`
              : `- ${node.target ? `[${node.target.ref}] ${node.target.action} ` : ''}**${markdownText(node.text)}** (field${!compact && node.position ? `; ${node.position}` : ''}): ${markdownText(node.value ?? '') || '[empty]'}${state}${choices(node)}`
          );
        else if (node.kind === 'alert' || node.kind === 'status') {
          append(
            `> **${node.kind === 'alert' ? 'Alert' : 'Status'}:** ${inline(node)}${state}`
          );
          append('');
        } else if (node.kind === 'paragraph') {
          append(inline(node));
          append('');
        } else if (node.kind === 'unavailable') append(`> ${inline(node)}.`);
        else render(node.children, level);
      }
      flushText();
    };
    if (!compact) {
      append(
        `# ${markdownText(document.title.slice(0, 200) || 'Current page')}`
      );
      append('');
      append(
        '> Viewport positions are approximate percentages from the top-left corner. Rendered viewport content and opted-in chart data are included; exclusions apply to both.'
      );
      append('');
    }
    for (const { target, position } of scrollTargets) {
      const location =
        target.label === 'Scrollable region' ? ` · ${position}` : '';
      append(
        `- [${target.ref}] scroll ${markdownText(target.label)} (${target.scrollDirections?.join(', ')})${location}`
      );
    }
    if (scrollTargets.length) append('');
    render(nodes, compact ? 1 : 2);
    const url = new URL(window.location.href);
    url.username = '';
    url.password = '';
    url.search = '';
    url.hash = '';
    return {
      capturedAt: new Date().toISOString(),
      revision,
      url: url.href,
      title: document.title.slice(0, 200),
      content: lines.join('\n').trim(),
      truncated: truncated || chartLimited,
    };
  }

  function isIgnored(element: Element): boolean {
    if (element.closest(ignoreSelector)) return true;
    const boundary = shadowBoundary(element);
    return Boolean(boundary && isIgnored(boundary));
  }
  function describe(element: Element, scope?: Element) {
    if (
      !element.isConnected ||
      !inCaptureScope(element, scope) ||
      isPrivateElement(element)
    )
      return undefined;
    const bounds = element.getBoundingClientRect();
    const text = element.matches(PAGE_CONTEXT_FIELDS)
      ? readPageElementValue(element).slice(0, 240)
      : pageLabelText(element, 240);
    return {
      tag: element.tagName.toLowerCase().slice(0, 100),
      role: element.getAttribute('role')?.slice(0, 100),
      label: label(element, scope),
      text: text.replace(/\s+/g, ' ').trim().slice(0, 240),
      bounds: {
        x: Math.round(bounds.x),
        y: Math.round(bounds.y),
        width: Math.round(bounds.width),
        height: Math.round(bounds.height),
      },
    };
  }
  return {
    capture,
    isExcluded: isPrivateElement,
    isSlottedTextExcluded,
    isIgnored,
    isValueExcluded: isPageValueExcluded,
    readValue: readPageElementValue,
    labelText: pageLabelText,
    describe,
  };
}
