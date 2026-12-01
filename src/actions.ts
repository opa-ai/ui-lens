import type { createPageCapture } from './capture';
import type {
  ActionKind,
  ActionTarget,
  ActionTargetHint,
  InteractionPolicy,
  PageAction,
  PageActionExecutionOptions,
} from './types';
import type { Point } from './action-cursor';
import { showActionCursor } from './action-cursor';
import { scrollRegion, scrollStep } from './scroll';

function kindOf(el: HTMLElement): ActionKind | undefined {
  if (el instanceof HTMLSelectElement && !el.multiple) return 'select';
  if (
    el instanceof HTMLTextAreaElement ||
    (el instanceof HTMLInputElement &&
      ['text', 'number', 'email', 'search', 'tel', 'url'].includes(el.type))
  )
    return 'fill';
  if (
    el.matches(
      'button, [role="button"], input[type="checkbox"], input[type="radio"]'
    )
  )
    return 'click';
}

// Locate an exposed point on the destination, including partially covered lanes.
function exposedPoint(element: HTMLElement, sampleEdges = false) {
  const box = element.getBoundingClientRect();
  const left = Math.max(0, box.left);
  const right = Math.min(innerWidth, box.right);
  const top = Math.max(0, box.top);
  const bottom = Math.min(innerHeight, box.bottom);
  if (left >= right || top >= bottom) return;
  const fractions = sampleEdges ? [0.5, 0.2, 0.8] : [0.5];
  for (const row of fractions)
    for (const column of fractions) {
      const x = left + (right - left) * column;
      const y = top + (bottom - top) * row;
      if (element.contains(document.elementFromPoint(x, y))) return { x, y };
    }
}

function nextPaintFrame() {
  return new Promise<void>((resolve) => {
    const frame = requestAnimationFrame(() => {
      clearTimeout(timer);
      resolve();
    });
    // Background tabs may pause animation frames while the request expires.
    const timer = setTimeout(() => {
      cancelAnimationFrame(frame);
      resolve();
    }, 50);
  });
}

function dragPath(start: Point, end: Point) {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const distance = Math.hypot(dx, dy);
  const duration = Math.max(295, Math.min(925, 195 + distance * 0.79));
  const bend = Math.min(22, distance * 0.075);
  const mostlyHorizontal = Math.abs(dx) >= Math.abs(dy);
  return {
    duration,
    pointAt(progress: number) {
      const ease = progress * progress * (3 - 2 * progress);
      const arc = 4 * bend * ease * (1 - ease);
      return {
        x: Math.max(
          0,
          Math.min(
            innerWidth - 1,
            start.x + dx * ease + (mostlyHorizontal ? 0 : arc)
          )
        ),
        y: Math.max(
          0,
          Math.min(
            innerHeight - 1,
            start.y + dy * ease - (mostlyHorizontal ? arc : 0)
          )
        ),
      };
    },
  };
}

async function dispatchDrag(
  source: HTMLElement,
  destination: HTMLElement,
  showCursor: boolean,
  interrupted: () => 'cancelled' | 'stale_target' | undefined
) {
  const start = exposedPoint(source, true);
  const end = exposedPoint(destination, true);
  if (!start || !end || source.contains(destination)) return 'unsupported';
  const cursor = showCursor ? showActionCursor(source, start) : undefined;
  const animate =
    cursor && !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const dataTransfer = new DataTransfer();
  const fire = (element: HTMLElement, type: string, point: Point) =>
    element.dispatchEvent(
      new DragEvent(type, {
        bubbles: true,
        cancelable: true,
        composed: true,
        dataTransfer,
        clientX: point.x,
        clientY: point.y,
      })
    );

  let point = start;
  let started = false;
  let enteredDestinationAt: number | undefined;
  let dropped = false;
  const move = (next: Point) => {
    point = next;
    cursor?.move(point);
    if (!fire(source, 'drag', point)) return 'cancelled';
    const hit = document.elementFromPoint(point.x, point.y);
    if (destination.contains(hit)) {
      if (enteredDestinationAt === undefined) {
        fire(destination, 'dragenter', point);
        enteredDestinationAt = performance.now();
      }
      return !fire(destination, 'dragover', point);
    }
    if (enteredDestinationAt !== undefined)
      fire(destination, 'dragleave', point);
    enteredDestinationAt = undefined;
  };

  try {
    started = fire(source, 'dragstart', start);
    if (!started) return 'unsupported';
    const allowed = dataTransfer.effectAllowed.toLowerCase();
    dataTransfer.dropEffect =
      allowed === 'all' ||
      allowed === 'uninitialized' ||
      allowed.includes('move')
        ? 'move'
        : allowed.includes('copy')
          ? 'copy'
          : allowed.includes('link')
            ? 'link'
            : 'none';
    if (animate) {
      // Give the app a beat to show the card being picked up.
      await new Promise<void>((resolve) => setTimeout(resolve, 48));
      const path = dragPath(start, end);
      const beginsAt = performance.now();
      while (performance.now() - beginsAt < path.duration) {
        await nextPaintFrame();
        const status = interrupted();
        if (status) return status;
        const progress = Math.min(
          1,
          (performance.now() - beginsAt) / path.duration
        );
        if (progress === 1) break;
        if (move(path.pointAt(progress)) === 'cancelled') return 'unsupported';
      }
    }
    const status = interrupted();
    if (status) return status;
    const landing = exposedPoint(destination, true);
    if (!landing || move(landing) !== true) return 'unsupported';
    const settle =
      enteredDestinationAt === undefined
        ? 0
        : 80 - (performance.now() - enteredDestinationAt);
    if (animate && settle > 0) {
      // Pause only if the destination has just highlighted.
      await new Promise<void>((resolve) => setTimeout(resolve, settle));
      const status = interrupted();
      if (status) return status;
      const currentLanding = exposedPoint(destination, true);
      if (!currentLanding || move(currentLanding) !== true)
        return 'unsupported';
    }
    const beforeDrop = interrupted();
    if (beforeDrop) return beforeDrop;
    fire(destination, 'drop', point);
    dropped = true;
    return 'dispatched';
  } finally {
    if (!dropped) {
      dataTransfer.dropEffect = 'none';
      if (enteredDestinationAt !== undefined)
        fire(destination, 'dragleave', point);
    }
    if (started) fire(source, 'dragend', point);
    cursor?.finish({ linger: 130, fade: animate ? 150 : 0 });
  }
}

export function createActionController(
  page: ReturnType<typeof createPageCapture>,
  policy?: InteractionPolicy,
  showCursor = false
) {
  type TrackedTarget = {
    element: HTMLElement;
    target: ActionTarget;
    value?: string;
    hint?: ActionTargetHint;
    mutationScope?: { boundary: Element; ancestors: Set<Node> };
  };
  const refs = new Map<string, TrackedTarget>();
  let captureRoot: Element | undefined;
  let activeDrag: { source: HTMLElement; destination: HTMLElement } | undefined;
  let revision = '',
    url = '',
    observer: MutationObserver | undefined;
  function clear() {
    observer?.disconnect();
    observer = undefined;
    captureRoot = undefined;
    refs.clear();
    revision = '';
  }
  // Chat updates and inspector UI must not invalidate an app control.
  function appMutation(record: MutationRecord) {
    const element =
      record.target instanceof Element
        ? record.target
        : record.target.parentElement;
    if (element && page.isIgnored(element)) return false;
    const changed = [...record.addedNodes, ...record.removedNodes];
    return (
      !changed.length ||
      changed.some((node) => !(node instanceof Element && page.isIgnored(node)))
    );
  }
  function mutationScopeFor(
    element: HTMLElement,
    action: ActionTarget['action']
  ) {
    if (action !== 'drag' && action !== 'drop' && action !== 'scroll') return;
    // An inferred lane's header is a sibling of its drop region.
    const boundary =
      action === 'drop' && !element.hasAttribute('data-ui-lens-dropzone')
        ? (element.parentElement ?? element)
        : element;
    const ancestors = new Set<Node>();
    for (
      let parent: Element | null = boundary;
      parent;
      parent = parent.parentElement
    )
      ancestors.add(parent);
    return { boundary, ancestors };
  }
  function invalidateChangedTargets(records: MutationRecord[]) {
    const changes = records.filter((record) => {
      // Drag handlers commonly change these classes or styles while the gesture is active.
      if (
        activeDrag &&
        record.type === 'attributes' &&
        (record.attributeName === 'class' ||
          record.attributeName === 'style') &&
        (record.target === activeDrag.source ||
          record.target === activeDrag.destination)
      )
        return false;
      return appMutation(record);
    });
    if (!changes.length) return;
    for (const [ref, { mutationScope, target }] of refs) {
      if (
        !mutationScope ||
        changes.some((record) => {
          const { boundary, ancestors } = mutationScope;
          if (target.action === 'scroll') {
            // Content can load or animate without replacing its scroll container.
            if (record.type === 'attributes' && record.target === boundary)
              return (
                record.attributeName !== 'class' &&
                record.attributeName !== 'style'
              );
            return Array.from(record.removedNodes).some((node) =>
              ancestors.has(node)
            );
          }
          if (boundary.contains(record.target)) return true;
          if (
            record.type === 'attributes' &&
            record.target === boundary.parentElement
          )
            return true;
          return [...record.addedNodes, ...record.removedNodes].some((node) =>
            ancestors.has(node)
          );
        })
      )
        refs.delete(ref);
    }
    if (!refs.size) clear();
  }
  function selectChoices(select: HTMLSelectElement) {
    const seen = new Set<string>();
    const choices: NonNullable<ActionTarget['choices']> = [];
    for (const option of select.options) {
      // The native value setter selects the first option for a duplicate value.
      const value = option.value;
      if (seen.has(value)) continue;
      seen.add(value);
      if (
        value.length > 4096 ||
        option.matches(':disabled') ||
        page.isExcluded(option) ||
        page.isValueExcluded(option)
      )
        continue;
      const text = page.labelText(option);
      // Without a value attribute the submitted value includes all descendant
      // text. Withhold that choice if its value would reveal excluded content.
      if (
        !option.hasAttribute('value') &&
        text.replace(/\s+/g, ' ').trim() !== value.replace(/\s+/g, ' ').trim()
      )
        continue;
      choices.push({
        label: (option.getAttribute('label') || text).slice(0, 160),
        value,
      });
      if (choices.length === 25) break;
    }
    return choices;
  }
  function targetFor(
    element: HTMLElement,
    ref: string,
    hint?: ActionTargetHint
  ): ActionTarget | undefined {
    if (
      !policy ||
      policy.mode === 'readonly' ||
      !policy.root.contains(element) ||
      !captureRoot?.contains(element) ||
      !element.isConnected ||
      page.isExcluded(element) ||
      page.isValueExcluded(element) ||
      element.closest(
        '[data-ui-lens-readonly], [aria-disabled="true"], [aria-readonly="true"]'
      ) ||
      element.matches(':disabled, [readonly]')
    )
      return;
    const action = hint
      ? hint.action
      : policy.actions.includes('drag') &&
          element.getAttribute('draggable') === 'true'
        ? 'drag'
        : kindOf(element);
    if (
      !action ||
      !policy.actions.includes(action === 'drop' ? 'drag' : action)
    )
      return;
    if (
      (action === 'drag' || action === 'drop') &&
      (typeof DataTransfer !== 'function' || typeof DragEvent !== 'function')
    )
      return;
    const scroll = action === 'scroll' ? scrollRegion(element) : undefined;
    if (action === 'scroll' && !scroll) return;
    if (
      !exposedPoint(
        element,
        action === 'drop' || action === 'drag' || action === 'scroll'
      )
    )
      return;
    const description = page.describe(element, captureRoot);
    if (!description) return;
    const owner = element.closest(
      'tr, [role="row"], li, article, [role="dialog"], fieldset'
    );
    const title =
      action === 'drag'
        ? element.querySelector('h1,h2,h3,h4,h5,h6,[role="heading"],p')
        : null;
    return {
      ref,
      action,
      ...(scroll && { scrollDirections: scroll.directions }),
      label:
        hint?.label ||
        (description.label === description.tag
          ? (title && page.describe(title, captureRoot)?.text) ||
            description.text ||
            description.label
          : description.label),
      ...(element instanceof HTMLSelectElement && {
        choices: selectChoices(element),
      }),
      context: owner ? (page.describe(owner, captureRoot)?.text ?? '') : '',
    };
  }
  function fieldValue(el: HTMLElement) {
    return el instanceof HTMLInputElement ||
      el instanceof HTMLTextAreaElement ||
      el instanceof HTMLSelectElement
      ? el.value
      : undefined;
  }
  return {
    clear,
    snapshotTargets: () =>
      [...refs.values()].map(({ target }) => ({ ...target })),
    capture(id: string, scope?: Element) {
      clear();
      if (!policy || policy.mode === 'readonly') return;
      const root = scope ?? policy.root;
      if (!policy.root.contains(root)) return;
      captureRoot = root;
      revision = id;
      url = location.href;
      observer = new MutationObserver(invalidateChangedTargets);
      observer.observe(policy.root, {
        attributes: true,
        subtree: true,
        characterData: true,
        childList: true,
      });
      const registered = new WeakMap<Element, ActionTarget>();
      const dropZones = new WeakMap<Element, ActionTarget>();
      const scrollAreas = new WeakMap<Element, ActionTarget>();
      return (el: Element, hint?: ActionTargetHint) => {
        const registrations =
          hint?.action === 'drop'
            ? dropZones
            : hint?.action === 'scroll'
              ? scrollAreas
              : registered;
        const previous = registrations.get(el);
        if (previous) return previous;
        if (!(el instanceof HTMLElement) || refs.size >= 64) return;
        const target = targetFor(el, 'e' + (refs.size + 1), hint);
        if (!target) return;
        refs.set(target.ref, {
          element: el,
          target,
          value: fieldValue(el),
          hint,
          mutationScope: mutationScopeFor(el, target.action),
        });
        registrations.set(el, target);
        return target;
      };
    },
    async act(request: PageAction, options?: PageActionExecutionOptions) {
      const expired = () =>
        options?.signal?.aborted ||
        (options?.expiresAt !== undefined && Date.now() >= options.expiresAt);
      if (!policy || policy.mode === 'readonly')
        return { status: 'readonly' } as const;
      const record = refs.get(request.ref);
      const destination =
        request.action === 'drag'
          ? refs.get(request.destinationRef)
          : undefined;
      const isCurrent = (target: TrackedTarget) => {
        if (refs.get(target.target.ref) !== target) return false;
        const live = targetFor(target.element, target.target.ref, target.hint);
        if (request.action === 'scroll' && target.target.action === 'scroll')
          return Boolean(live?.scrollDirections?.includes(request.direction));
        return (
          JSON.stringify(target.target) === JSON.stringify(live) &&
          fieldValue(target.element) === target.value
        );
      };
      const current = () => {
        if (observer) invalidateChangedTargets(observer.takeRecords());
        return (
          revision.length > 0 &&
          revision === request.revision &&
          url === location.href &&
          record &&
          isCurrent(record) &&
          (request.action !== 'drag' ||
            (destination?.target.action === 'drop' && isCurrent(destination)))
        );
      };
      if (expired()) return { status: 'cancelled' } as const;
      if (
        request.action === 'scroll' &&
        record?.target.action === 'scroll' &&
        !record.target.scrollDirections?.includes(request.direction)
      )
        return { status: 'unsupported' } as const;
      if (activeDrag || !record || !current())
        return { status: 'stale_target' } as const;
      if (
        request.action !== record.target.action ||
        ('value' in request &&
          (typeof request.value !== 'string' || request.value.length > 4096)) ||
        (request.action === 'select' &&
          !record.target.choices?.some(
            (choice) => choice.value === request.value
          ))
      )
        return { status: 'unsupported' } as const;
      const proposal = Object.freeze({
        ...record.target,
        ...('value' in request && { value: request.value }),
        ...(request.action === 'scroll' && { direction: request.direction }),
        ...(destination && {
          destination: Object.freeze({
            ref: destination.target.ref,
            label: destination.target.label,
          }),
        }),
      });
      if (
        policy.mode === 'confirm' &&
        (await policy.confirm(proposal)) !== true
      )
        return { status: 'denied' } as const;
      if (expired()) return { status: 'cancelled' } as const;
      if (!current()) return { status: 'stale_target' } as const;
      const el = record.element;
      if (request.action === 'drag') {
        if (!destination || activeDrag)
          return { status: 'stale_target' } as const;
        activeDrag = { source: el, destination: destination.element };
        try {
          const status = await dispatchDrag(
            el,
            destination.element,
            showCursor,
            () => {
              if (expired()) return 'cancelled';
              if (!current()) return 'stale_target';
            }
          );
          return { status };
        } finally {
          activeDrag = undefined;
          if (revision === request.revision) clear();
        }
      }
      const start = showCursor
        ? exposedPoint(el, request.action === 'scroll')
        : undefined;
      const cursor = start ? showActionCursor(el, start) : undefined;
      const smoothScroll =
        request.action === 'scroll' &&
        Boolean(cursor) &&
        !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      try {
        clear(); // A proposal can be executed only once, including concurrent confirmations.
        if (request.action === 'scroll') {
          const region = scrollRegion(el);
          if (!region?.directions.includes(request.direction))
            return { status: 'stale_target' } as const;
          await scrollStep(
            region.element,
            request.direction,
            smoothScroll,
            options?.signal
          );
          await nextPaintFrame();
          if (expired()) return { status: 'cancelled' } as const;
        } else if (request.action === 'click') el.click();
        else {
          // Invoke the native setter so controlled frameworks see the input event.
          const proto =
            el instanceof HTMLSelectElement
              ? HTMLSelectElement.prototype
              : el instanceof HTMLTextAreaElement
                ? HTMLTextAreaElement.prototype
                : HTMLInputElement.prototype;
          Object.getOwnPropertyDescriptor(proto, 'value')?.set?.call(
            el,
            request.value
          );
          el.dispatchEvent(new Event('input', { bubbles: true }));
          el.dispatchEvent(new Event('change', { bubbles: true }));
        }
        return { status: 'dispatched' } as const;
      } finally {
        cursor?.finish(smoothScroll ? { linger: 130, fade: 150 } : undefined);
      }
    },
  };
}
