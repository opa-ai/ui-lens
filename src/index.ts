import { createPageDetailInspector } from './page-details';
import type {
  PageActionExecutionOptions,
  PageAction,
  PageContextOptions,
  PageSnapshot,
} from './types';
import { mountInspector } from './inspector';
import { createActionController } from './actions';
import { createPageCapture } from './capture';
import { createSnapshotId } from './uuid';
import { createInteractionTracker } from './interaction';

export {
  createPageCapture,
  PAGE_CONTEXT_FIELDS,
  SENSITIVE_FIELD_SELECTOR,
} from './capture';
export { createSnapshotId } from './uuid';
export { connectUILens } from './connect-ui-lens';
export type {
  UILensBrowserTransport,
  UILensBrowserOptions,
} from './connect-ui-lens';
export { createUILensTools } from './ui-lens-tools';
export type { UILensHarnessTransport, UILensTool } from './ui-lens-tools';
export { createUILensBridge } from './ui-lens-bridge';
export type {
  UILensPairing,
  UILensToolCall,
  UILensToolName,
  UILensToolOptions,
} from './tool-connection';
export { createPageScreenshotTool } from './page-screenshot';
export type {
  PageScreenshotImage,
  PageScreenshotOptions,
} from './page-screenshot';
export type {
  PageAction,
  PageActionExecutionOptions,
  ActionKind,
  ActionTarget,
  InteractionPolicy,
  PageContextOptions,
  PageSnapshot,
  PageInteraction,
  ElementContext,
  ViewportBounds,
  ScrollDirection,
  PageDetailResult,
} from './types';

/** Creating a client has no side effects; start/stop explicitly own browser listeners. */
export function createUILens(options: PageContextOptions = {}) {
  const budget = options.maxTokens;
  if (
    budget !== undefined &&
    (!Number.isSafeInteger(budget) || budget < 128 || budget > 16000)
  ) {
    throw new RangeError('maxTokens must be an integer from 128 to 16000.');
  }
  const measure =
    options.countTokens ??
    ((text: string) => new TextEncoder().encode(text).length);
  const page = createPageCapture(options);
  const interaction = createInteractionTracker(
    page,
    options.interactionMaxAgeMs
  );
  const actions = createActionController(
    page,
    options.interaction,
    options.showActionCursor
  );
  const details = options.inspectDetails
    ? createPageDetailInspector(page)
    : undefined;
  let detailScope: Element | undefined;
  let inspector: ReturnType<typeof mountInspector> | undefined;
  const escapeDetailLabel = (label: string) =>
    label.replace(/([\\`*_[\]<>|#])/g, '\\$1');
  function capture(
    root?: Element,
    compact = false,
    controller = actions,
    includeDetails = true
  ): PageSnapshot {
    const scope =
      root ??
      (options.interaction && options.interaction.mode !== 'readonly'
        ? options.interaction.root
        : undefined);
    const revision = createSnapshotId();
    const register = controller.capture(revision, root);
    const snap = page.capture(
      scope,
      interaction.focusElement(),
      compact,
      register,
      revision
    );
    if (register && !compact)
      Object.defineProperty(snap, 'targets', {
        value: controller.snapshotTargets(),
        enumerable: false,
      });
    if (details && !includeDetails && controller === actions) {
      details.clear();
      detailScope = undefined;
    }
    if (details && includeDetails && controller === actions) {
      detailScope = scope ?? document.body;
      const entries = details.capture(revision, detailScope);
      if (entries.length) {
        const lines = [
          '## Details on demand',
          ...entries.map(
            ({ ref, label, group }) =>
              `- [${ref}] ${escapeDetailLabel([group, label].filter(Boolean).join(' · '))} (tooltip)`
          ),
        ];
        const appendix = '\n\n' + lines.join('\n');
        if (snap.content.length + appendix.length <= 16000) {
          snap.content += appendix;
          Object.defineProperty(snap, 'detailRefs', {
            value: entries.map((item) => item.ref),
            enumerable: false,
          });
        }
      }
    }
    snap.interaction = interaction.read(scope);
    return snap;
  }
  function formatForModel(
    snapshot: PageSnapshot,
    rewriteContent?: (content: string) => string
  ) {
    const { selection, hoveredElement, pointer } = snapshot.interaction ?? {};
    const hints: string[] = [];
    if (selection)
      hints.push(
        'Selected ' +
          JSON.stringify(selection.text) +
          (selection.truncated ? ' (partial)' : '')
      );
    if (hoveredElement)
      hints.push(
        'Hover ' + JSON.stringify(hoveredElement.text || hoveredElement.label)
      );
    if (pointer)
      hints.push(
        `Pointer ${Math.round(pointer.x)},${Math.round(pointer.y)} / ${pointer.viewportWidth}×${pointer.viewportHeight}`
      );
    if (snapshot.truncated) hints.push('Partial viewport snapshot');
    const content = rewriteContent?.(snapshot.content) ?? snapshot.content;
    const markdown = [...hints, content].join('\n');
    if (budget === undefined || measure(markdown) <= budget)
      return { revision: snapshot.revision, content: markdown };
    const marker = '\n[truncated]';
    const chars = Array.from(markdown);
    let low = 0,
      high = chars.length;
    while (low < high) {
      const mid = Math.ceil((low + high) / 2);
      if (measure(chars.slice(0, mid).join('') + marker) <= budget) low = mid;
      else high = mid - 1;
    }
    let prefix = chars.slice(0, low).join('');
    const line = prefix.lastIndexOf('\n');
    if (line > 0 && measure(prefix.slice(0, line) + marker) <= budget)
      prefix = prefix.slice(0, line);
    return { revision: snapshot.revision, content: prefix + marker };
  }
  function preview() {
    const temporary = createActionController(page, options.interaction);
    try {
      const snapshot = capture(undefined, true, temporary);
      return { snapshot, markdown: formatForModel(snapshot).content };
    } finally {
      temporary.clear();
    }
  }
  return {
    start: () => {
      interaction.start();
      if (
        options.debug &&
        !inspector &&
        typeof document !== 'undefined' &&
        document.body
      )
        inspector = mountInspector(preview);
    },
    stop: () => {
      inspector?.remove();
      inspector = undefined;
      actions.clear();
      details?.clear();
      detailScope = undefined;
      interaction.stop();
    },
    act: (request: PageAction, options?: PageActionExecutionOptions) =>
      actions.act({ ...request }, options),
    inspectPageDetails(
      request: { revision: string; refs: readonly string[] },
      execution?: PageActionExecutionOptions
    ) {
      return detailScope && details
        ? details.inspect(request, detailScope, execution)
        : Promise.resolve({ status: 'unavailable' as const, items: [] });
    },
    clearInteraction: interaction.clear,
    capture(
      root?: Element,
      { includeDetails = true }: { includeDetails?: boolean } = {}
    ) {
      const snapshot = capture(root, false, actions, includeDetails);
      inspector?.record('capture', snapshot, snapshot.content);
      return snapshot;
    },
    captureForModel(
      root?: Element,
      rewriteContent?: (content: string) => string
    ) {
      const snapshot = capture(root, true);
      const payload = formatForModel(snapshot, rewriteContent);
      inspector?.record('captureForModel', snapshot, payload.content);
      return payload;
    },
  };
}
