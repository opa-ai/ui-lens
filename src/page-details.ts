import type { createPageCapture } from './capture';
import type { PageActionExecutionOptions, PageDetailResult } from './types';

const triggerSelector = '[title], [aria-describedby], [data-ui-lens-detail]';
const tooltipSelector = '[role="tooltip"], [data-ui-lens-tooltip]';
const fieldSelector = 'input, textarea, select, [contenteditable]';

type Capture = ReturnType<typeof createPageCapture>;

function linkedTooltips(trigger: Element) {
  const root = trigger.getRootNode();
  const ids =
    trigger.getAttribute('aria-describedby')?.trim().split(/\s+/) ?? [];
  return ids.slice(0, 8).flatMap((id) => {
    const element = (
      root instanceof ShadowRoot ? root : trigger.ownerDocument
    ).getElementById(id);
    return element?.matches(tooltipSelector) ? [element] : [];
  });
}

function visible(element: Element): boolean {
  const box = element.getBoundingClientRect();
  if (
    !box.width ||
    !box.height ||
    box.bottom <= 0 ||
    box.right <= 0 ||
    box.top >= innerHeight ||
    box.left >= innerWidth
  )
    return false;
  const style = getComputedStyle(element);
  return (
    style.visibility === 'visible' &&
    style.display !== 'none' &&
    style.opacity !== '0'
  );
}

export function createPageDetailInspector(page: Capture) {
  const targets = new Map<string, { element: Element; label: string }>();
  let revision = '';
  let url = '';
  let inspecting = false;

  const permitted = (element: Element) =>
    element.isConnected &&
    !page.isExcluded(element) &&
    !page.isValueExcluded(element);

  function labelFor(element: Element, scope: Element) {
    const marker = element.getAttribute('data-ui-lens-detail')?.trim();
    if (marker) return marker.replace(/\s+/g, ' ').slice(0, 120);
    const described = page.describe(element, scope);
    return (described?.text || described?.label || 'Element')
      .replace(/\s+/g, ' ')
      .slice(0, 120);
  }

  function popupText(element: Element) {
    if (!permitted(element) || !visible(element)) return '';
    const walker = element.ownerDocument.createTreeWalker(
      element,
      NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT,
      {
        acceptNode(node) {
          if (!(node instanceof Element))
            return page.isSlottedTextExcluded(node)
              ? NodeFilter.FILTER_REJECT
              : NodeFilter.FILTER_ACCEPT;
          if (!permitted(node) || node.matches(fieldSelector))
            return NodeFilter.FILTER_REJECT;
          const style = getComputedStyle(node);
          return style.display === 'none' ||
            style.visibility === 'hidden' ||
            style.opacity === '0'
            ? NodeFilter.FILTER_REJECT
            : NodeFilter.FILTER_SKIP;
        },
      }
    );
    const text: string[] = [];
    let length = 0;
    for (
      let node = walker.nextNode();
      node && text.length < 40 && length < 240;
      node = walker.nextNode()
    ) {
      const part = node.textContent?.trim();
      if (part) {
        text.push(part.slice(0, 240));
        length += part.length + 1;
      }
    }
    return text
      .join(' ')
      .replace(/\s+/g, ' ')
      .replace(/\s+:/g, ':')
      .slice(0, 240);
  }

  function popups(trigger: Element, scope: Element) {
    const group =
      trigger.closest('figure, [data-ui-lens-detail-scope]') ?? scope;
    return Array.from(
      new Set([
        ...linkedTooltips(trigger),
        ...group.querySelectorAll(tooltipSelector),
      ])
    ).filter((element) => scope.contains(element) && permitted(element));
  }

  async function reveal(
    element: Element,
    scope: Element,
    stopped: () => boolean
  ) {
    const title = element.getAttribute('title')?.trim();
    if (title) return title.replace(/\s+/g, ' ').slice(0, 240);
    const linked = linkedTooltips(element).find(
      (node) => scope.contains(node) && Boolean(popupText(node))
    );
    if (linked) return popupText(linked);

    const rect = element.getBoundingClientRect();
    const x = (Math.max(0, rect.left) + Math.min(innerWidth, rect.right)) / 2;
    const y = (Math.max(0, rect.top) + Math.min(innerHeight, rect.bottom)) / 2;
    if (!element.contains(document.elementFromPoint(x, y))) return;
    const initial = new Map(
      popups(element, scope).map((popup) => [popup, popupText(popup)])
    );
    const init = { bubbles: true, composed: true, clientX: x, clientY: y };
    try {
      if (typeof PointerEvent === 'function') {
        element.dispatchEvent(
          new PointerEvent('pointerover', { ...init, pointerType: 'mouse' })
        );
        element.dispatchEvent(
          new PointerEvent('pointermove', { ...init, pointerType: 'mouse' })
        );
      }
      element.dispatchEvent(new MouseEvent('mouseover', init));
      element.dispatchEvent(new MouseEvent('mousemove', init));
      const deadline = performance.now() + 750;
      while (!stopped()) {
        const changed = popups(element, scope).flatMap((popup) => {
          const text = popupText(popup);
          return text && initial.get(popup) !== text ? [text] : [];
        });
        const unique = [...new Set(changed)];
        if (unique.length === 1) return unique[0];
        if (performance.now() >= deadline) return;
        await new Promise<void>((resolve) => setTimeout(resolve, 25));
      }
    } finally {
      if (!element.matches(':hover')) {
        if (typeof PointerEvent === 'function')
          element.dispatchEvent(
            new PointerEvent('pointerout', { ...init, pointerType: 'mouse' })
          );
        element.dispatchEvent(new MouseEvent('mouseout', init));
      }
    }
  }

  function clear() {
    revision = '';
    targets.clear();
  }

  return {
    clear,
    capture(id: string, scope: Element) {
      clear();
      revision = id;
      url = location.href;
      let scanned = 0;
      for (const element of scope.querySelectorAll(triggerSelector)) {
        if (++scanned > 500 || targets.size === 48) break;
        if (
          !permitted(element) ||
          !visible(element) ||
          element.closest(fieldSelector)
        )
          continue;
        if (
          !element.hasAttribute('data-ui-lens-detail') &&
          !element.getAttribute('title')?.trim() &&
          !linkedTooltips(element).length
        )
          continue;
        const ref = 'd' + (targets.size + 1);
        targets.set(ref, { element, label: labelFor(element, scope) });
      }
      return Array.from(targets, ([ref, { element, label }]) => {
        const caption = element
          .closest('figure')
          ?.querySelector(':scope > figcaption');
        const group =
          caption && scope.contains(caption) && permitted(caption)
            ? page.labelText(caption).trim().slice(0, 100)
            : undefined;
        return { ref, label, group };
      });
    },
    async inspect(
      request: { revision: string; refs: readonly string[] },
      scope: Element,
      options?: PageActionExecutionOptions
    ): Promise<PageDetailResult> {
      if (inspecting || request.revision !== revision || url !== location.href)
        return { status: 'stale_target', items: [] };
      const changed = () =>
        request.revision !== revision || url !== location.href;
      const expired = () =>
        options?.signal?.aborted ||
        (options?.expiresAt !== undefined && Date.now() >= options.expiresAt);
      const items: PageDetailResult['items'] = [];
      inspecting = true;
      try {
        for (const ref of [...new Set(request.refs)].slice(0, 12)) {
          if (changed() || expired()) break;
          const target = targets.get(ref);
          if (
            !target ||
            !scope.contains(target.element) ||
            !permitted(target.element) ||
            !visible(target.element) ||
            labelFor(target.element, scope) !== target.label
          ) {
            items.push({ ref, status: 'stale_target' });
            continue;
          }
          const stopped = () =>
            changed() ||
            expired() ||
            !permitted(target.element) ||
            !scope.contains(target.element) ||
            labelFor(target.element, scope) !== target.label;
          const text = await reveal(target.element, scope, stopped);
          const status = stopped()
            ? 'stale_target'
            : text
              ? 'observed'
              : 'not_revealed';
          items.push({
            ref,
            label: target.label,
            status,
            ...(status === 'observed' && { text }),
          });
          // Let hover-out settle before comparing the next popup.
          await new Promise<void>((resolve) => setTimeout(resolve, 25));
        }
      } finally {
        inspecting = false;
      }
      return {
        status: changed() ? 'stale_target' : expired() ? 'unavailable' : 'ok',
        items,
      };
    },
  };
}
