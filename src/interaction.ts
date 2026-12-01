import type { PageInteraction, ViewportBounds } from './types';
import { inCaptureScope, type createPageCapture } from './capture';

type Capture = ReturnType<typeof createPageCapture>;
interface SelectionRecord {
  source: Element;
  ranges: Range[];
  field?: HTMLInputElement | HTMLTextAreaElement;
  start?: number;
  end?: number;
  observedAt: string;
}

/** Retains only the latest host-page hints; never records an interaction history. */
export function createInteractionTracker(page: Capture, maxAgeMs = 300000) {
  if (!Number.isFinite(maxAgeMs) || maxAgeMs < 0)
    throw new Error('interactionMaxAgeMs must be a finite nonnegative number');
  let running = false;
  let url = '';
  let inIgnoredRegion = false;
  let selection: SelectionRecord | undefined;
  let hovered: { element: Element; observedAt: string } | undefined;
  let pointer: PageInteraction['pointer'];
  const now = () => new Date().toISOString();
  const clear = () => {
    selection = undefined;
    hovered = undefined;
    pointer = undefined;
    inIgnoredRegion = false;
  };
  const checkLocation = () => {
    if (url !== window.location.href) {
      clear();
      url = window.location.href;
    }
  };
  const target = (event: Event): Element | undefined =>
    event
      .composedPath()
      .find((node): node is Element => node instanceof Element);
  const fresh = (at: string) => Date.now() - Date.parse(at) <= maxAgeMs;
  const allowed = (element: Element) =>
    element.isConnected &&
    !page.isExcluded(element) &&
    !page.isValueExcluded(element);
  const bounds = (rect: DOMRect): ViewportBounds => ({
    x: Math.round(rect.x),
    y: Math.round(rect.y),
    width: Math.round(rect.width),
    height: Math.round(rect.height),
  });

  const captureSelection = () => {
    checkLocation();
    const active = document.activeElement;
    if (active && page.isIgnored(active) && inIgnoredRegion) return;
    if (
      (active instanceof HTMLInputElement ||
        active instanceof HTMLTextAreaElement) &&
      !page.isIgnored(active)
    ) {
      if (page.isExcluded(active) || page.isValueExcluded(active)) {
        selection = undefined;
        return;
      }
      if (
        active.selectionStart !== null &&
        active.selectionEnd !== null &&
        active.selectionStart !== active.selectionEnd
      ) {
        selection = {
          source: active,
          field: active,
          start: active.selectionStart,
          end: active.selectionEnd,
          ranges: [],
          observedAt: now(),
        };
        return;
      }
    }
    const selected = document.getSelection();
    const anchor =
      selected?.anchorNode instanceof Element
        ? selected.anchorNode
        : selected?.anchorNode?.parentElement;
    const focus =
      selected?.focusNode instanceof Element
        ? selected.focusNode
        : selected?.focusNode?.parentElement;
    if ((anchor && page.isIgnored(anchor)) || (focus && page.isIgnored(focus)))
      return;
    if (!selected || selected.isCollapsed || !selected.rangeCount) {
      if (!inIgnoredRegion) selection = undefined;
      return;
    }
    if (!anchor || !focus || !allowed(anchor) || !allowed(focus)) {
      selection = undefined;
      return;
    }
    selection = {
      source: anchor,
      ranges: Array.from(
        { length: Math.min(selected.rangeCount, 8) },
        (_, index) => selected.getRangeAt(index).cloneRange()
      ),
      observedAt: now(),
    };
  };
  const onPointer = (event: PointerEvent) => {
    checkLocation();
    const element = target(event);
    if (!element) return;
    inIgnoredRegion = page.isIgnored(element);
    if (inIgnoredRegion) return;
    if (event.type === 'pointerdown') selection = undefined;
    if (!allowed(element)) {
      hovered = undefined;
      pointer = undefined;
      return;
    }
    const observedAt = now();
    hovered = { element, observedAt };
    pointer = {
      x: Math.max(0, Math.min(window.innerWidth, event.clientX)),
      y: Math.max(0, Math.min(window.innerHeight, event.clientY)),
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight,
      pointerType: event.pointerType || 'mouse',
      observedAt,
    };
  };
  const onFocus = (event: FocusEvent) => {
    checkLocation();
    const element = target(event);
    if (element) inIgnoredRegion = page.isIgnored(element);
  };
  const onNavigation = () => checkLocation();

  function readSelection(
    record: SelectionRecord,
    scope?: Element
  ): PageInteraction['selection'] {
    if (!fresh(record.observedAt) || !allowed(record.source)) return undefined;
    let text = '';
    let truncated = false;
    const rectangles: ViewportBounds[] = [];
    if (record.field) {
      text = record.field.value.slice(record.start, record.end);
      rectangles.push(bounds(record.field.getBoundingClientRect()));
    } else {
      let visited = 0;
      for (const range of record.ranges) {
        if (!range.commonAncestorContainer.isConnected) return undefined;
        const root = range.commonAncestorContainer;
        if (!inCaptureScope(root, scope)) return undefined;
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        let node: Node | null =
          root.nodeType === Node.TEXT_NODE ? root : walker.nextNode();
        while (node) {
          if (++visited > 3000 || text.length > 1500) {
            truncated = true;
            break;
          }
          const parent = node.parentElement;
          if (
            parent &&
            allowed(parent) &&
            !page.isSlottedTextExcluded(node) &&
            range.intersectsNode(node)
          ) {
            const style = getComputedStyle(parent);
            if (style.display !== 'none' && style.visibility !== 'hidden') {
              const part = document.createRange();
              part.selectNodeContents(node);
              if (range.compareBoundaryPoints(Range.START_TO_START, part) > 0)
                part.setStart(range.startContainer, range.startOffset);
              if (range.compareBoundaryPoints(Range.END_TO_END, part) < 0)
                part.setEnd(range.endContainer, range.endOffset);
              text += part.toString();
            }
          }
          node = walker.nextNode();
        }
        if (typeof range.getClientRects === 'function')
          rectangles.push(
            ...Array.from(range.getClientRects())
              .slice(0, 4 - rectangles.length)
              .map(bounds)
          );
        if (truncated) break;
      }
    }
    text = text.replace(/\s+/g, ' ').trim();
    truncated ||= text.length > 1500;
    text = text.slice(0, 1500);
    const source = page.describe(record.source, scope);
    if (!text || !source) return undefined;
    return {
      text,
      observedAt: record.observedAt,
      source,
      bounds: rectangles,
      truncated,
    };
  }

  return {
    start() {
      if (running) return;
      running = true;
      url = window.location.href;
      document.addEventListener('pointermove', onPointer, true);
      document.addEventListener('pointerdown', onPointer, true);
      document.addEventListener('focusin', onFocus, true);
      document.addEventListener('pointerup', captureSelection, true);
      document.addEventListener('selectionchange', captureSelection);
      document.addEventListener('select', captureSelection, true);
      document.addEventListener('keyup', captureSelection, true);
      window.addEventListener('popstate', onNavigation);
      window.addEventListener('hashchange', onNavigation);
    },
    stop() {
      if (!running) return;
      running = false;
      document.removeEventListener('pointermove', onPointer, true);
      document.removeEventListener('pointerdown', onPointer, true);
      document.removeEventListener('focusin', onFocus, true);
      document.removeEventListener('pointerup', captureSelection, true);
      document.removeEventListener('selectionchange', captureSelection);
      document.removeEventListener('select', captureSelection, true);
      document.removeEventListener('keyup', captureSelection, true);
      window.removeEventListener('popstate', onNavigation);
      window.removeEventListener('hashchange', onNavigation);
      clear();
    },
    clear,
    focusElement() {
      if (!running) return;
      checkLocation();
      if (selection && fresh(selection.observedAt) && allowed(selection.source))
        return selection.source;
      if (hovered && fresh(hovered.observedAt) && allowed(hovered.element))
        return hovered.element;
    },
    read(scope?: Element): PageInteraction | undefined {
      if (!running) return undefined;
      checkLocation();
      const selected =
        selection && inCaptureScope(selection.source, scope)
          ? readSelection(selection, scope)
          : undefined;
      const source =
        hovered &&
        inCaptureScope(hovered.element, scope) &&
        fresh(hovered.observedAt) &&
        allowed(hovered.element)
          ? page.describe(hovered.element, scope)
          : undefined;
      const interaction: PageInteraction = {
        selection: selected,
        hoveredElement:
          source && hovered
            ? { ...source, observedAt: hovered.observedAt }
            : undefined,
        pointer:
          source && pointer && fresh(pointer.observedAt)
            ? { ...pointer }
            : undefined,
      };
      return interaction.selection ||
        interaction.hoveredElement ||
        interaction.pointer
        ? interaction
        : undefined;
    },
  };
}
