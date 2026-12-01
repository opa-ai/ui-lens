import type { ScrollDirection } from './types';

export function scrollOverflow(overflow: string): boolean {
  return ['auto', 'scroll', 'overlay'].includes(overflow);
}

function availableDirections(element: Element, viewport: boolean) {
  const style = getComputedStyle(element);
  const bodyStyle = viewport
    ? getComputedStyle(element.ownerDocument.body)
    : undefined;
  const allowed = (overflow: string, bodyOverflow?: string) =>
    viewport
      ? overflow !== 'hidden' &&
        overflow !== 'clip' &&
        bodyOverflow !== 'hidden' &&
        bodyOverflow !== 'clip'
      : scrollOverflow(overflow);
  const directions: ScrollDirection[] = [];
  const edge = 1; // Ignore subpixel rounding at the ends of a scroll range.
  const x = element.scrollWidth - element.clientWidth;
  if (x > edge && allowed(style.overflowX, bodyStyle?.overflowX)) {
    const rtl = style.direction === 'rtl';
    if (element.scrollLeft > (rtl ? -x : 0) + edge) directions.push('left');
    if (element.scrollLeft < (rtl ? 0 : x) - edge) directions.push('right');
  }
  const y = element.scrollHeight - element.clientHeight;
  if (y > edge && allowed(style.overflowY, bodyStyle?.overflowY)) {
    const reverse = style.flexDirection === 'column-reverse';
    if (element.scrollTop > (reverse ? -y : 0) + edge) directions.push('up');
    if (element.scrollTop < (reverse ? 0 : y) - edge) directions.push('down');
  }
  return directions;
}

export function scrollRegion(element: Element) {
  const doc = element.ownerDocument;
  if (element === doc.body && doc.scrollingElement) {
    const directions = availableDirections(doc.scrollingElement, true);
    if (directions.length) return { element: doc.scrollingElement, directions };
  }
  const directions = availableDirections(
    element,
    element === doc.scrollingElement
  );
  return directions.length ? { element, directions } : undefined;
}

function scrollSmoothly(
  element: Element,
  delta: ScrollToOptions,
  signal?: AbortSignal
) {
  const doc = element.ownerDocument;
  const eventTarget = element === doc.scrollingElement ? doc : element;
  return new Promise<void>((resolve) => {
    let settle = setTimeout(finish, 220);
    const deadline = setTimeout(finish, 1200);

    function finish() {
      clearTimeout(settle);
      clearTimeout(deadline);
      eventTarget.removeEventListener('scroll', onScroll);
      eventTarget.removeEventListener('scrollend', onEnd);
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }
    function onScroll(event: Event) {
      if (event.target !== eventTarget) return;
      // Fallback for browsers that do not emit scrollend.
      clearTimeout(settle);
      settle = setTimeout(finish, 90);
    }
    function onEnd(event: Event) {
      if (event.target === eventTarget) finish();
    }
    function onAbort() {
      element.scrollTo({
        left: element.scrollLeft,
        top: element.scrollTop,
        behavior: 'instant',
      });
      finish();
    }

    eventTarget.addEventListener('scroll', onScroll);
    eventTarget.addEventListener('scrollend', onEnd);
    signal?.addEventListener('abort', onAbort, { once: true });
    element.scrollBy({ ...delta, behavior: 'smooth' });
  });
}

export function scrollStep(
  element: Element,
  direction: ScrollDirection,
  smooth: boolean,
  signal?: AbortSignal
) {
  const horizontal = direction === 'left' || direction === 'right';
  const extent = horizontal ? element.clientWidth : element.clientHeight;
  const distance = Math.max(1, Math.round(extent * 0.8));
  const delta =
    direction === 'left' || direction === 'up' ? -distance : distance;
  const offset = { left: horizontal ? delta : 0, top: horizontal ? 0 : delta };
  if (smooth) return scrollSmoothly(element, offset, signal);
  element.scrollBy({ ...offset, behavior: 'instant' });
}
