import type { createUILens } from './index';
import type { PageAction, PageActionExecutionOptions } from './types';
import {
  bridgeUrl,
  isRecord,
  isToolName,
  readMessage,
  type UILensPairing,
  type UILensToolCall,
  type UILensToolOptions,
} from './tool-connection';

type Lens = Pick<
  ReturnType<typeof createUILens>,
  'captureForModel' | 'act' | 'inspectPageDetails'
>;

export type UILensBrowserTransport = (
  handle: (
    call: UILensToolCall,
    options?: PageActionExecutionOptions
  ) => Promise<unknown>
) => () => void;

export interface UILensBrowserOptions extends UILensToolOptions {
  onCapture?: (content: string) => void;
  onConnectionChange?: (connected: boolean) => void;
}

function pageAction(
  input: Record<string, unknown>,
  revision: string,
  refs: ReadonlyMap<string, string>
): PageAction | undefined {
  const ref = typeof input.ref === 'string' ? refs.get(input.ref) : undefined;
  if (!ref?.startsWith('e')) return;
  const { action, value, direction, destinationRef } = input;
  if (action === 'click') return { revision, ref, action };
  if (
    (action === 'fill' || action === 'select') &&
    typeof value === 'string' &&
    value.length <= 4096
  )
    return { revision, ref, action, value };
  if (action === 'drag' && typeof destinationRef === 'string') {
    const destination = refs.get(destinationRef);
    if (destination?.startsWith('e'))
      return { revision, ref, action, destinationRef: destination };
  }
  if (
    action === 'scroll' &&
    (direction === 'up' ||
      direction === 'down' ||
      direction === 'left' ||
      direction === 'right')
  )
    return { revision, ref, action, direction };
}

function connectSocket(
  { origin, pairingCode }: UILensPairing,
  handle: Parameters<UILensBrowserTransport>[0],
  onConnectionChange?: (connected: boolean) => void
) {
  const url = bridgeUrl(origin, '/bridge');
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  url.searchParams.set('pair', pairingCode);
  const socket = new WebSocket(url);
  const pending = new Map<string, AbortController>();
  function abortPending() {
    for (const controller of pending.values()) controller.abort();
    pending.clear();
  }

  socket.addEventListener('open', () => onConnectionChange?.(true));
  socket.addEventListener('close', () => {
    abortPending();
    onConnectionChange?.(false);
  });
  async function receive(data: unknown) {
    if (typeof data !== 'string') return;
    const request = readMessage(data);
    const requestId = request?.requestId;
    if (!request || typeof requestId !== 'string') return;
    if (request.cancel === true) {
      pending.get(requestId)?.abort();
      return;
    }
    if (
      !isToolName(request.tool) ||
      typeof request.expiresAt !== 'number' ||
      !Number.isFinite(request.expiresAt) ||
      pending.has(requestId)
    )
      return;

    const controller = new AbortController();
    pending.set(requestId, controller);
    try {
      const result = await handle(
        { tool: request.tool, input: request.input },
        { signal: controller.signal, expiresAt: request.expiresAt }
      );
      if (socket.readyState === WebSocket.OPEN && !controller.signal.aborted)
        socket.send(JSON.stringify({ requestId, result }));
    } finally {
      pending.delete(requestId);
    }
  }
  socket.addEventListener('message', (event) => {
    void receive(event.data).catch(() => socket.close());
  });
  return () => {
    abortPending();
    socket.close();
  };
}

/** Connect an existing browser lens to one harness. Start and stop the lens separately. */
export function connectUILens(
  lens: Lens,
  connection: UILensPairing | UILensBrowserTransport,
  options: UILensBrowserOptions = {}
) {
  const lifetime = new AbortController();
  const refs = new Map<string, string>();
  const scope = crypto.randomUUID().slice(0, 13).replace('-', '');
  let nextRef = 1;
  let revision: string | undefined;
  let busy = false;

  function capture() {
    refs.clear();
    const aliases = new Map<string, string>();
    // Use new aliases on each read so a previous ref cannot target a new element.
    const { content, revision: capturedRevision } = lens.captureForModel(
      undefined,
      (markdown) =>
        markdown.replace(/(?<!\\)\[([ed]\d+)\]/g, (_, ref: string) => {
          let alias = aliases.get(ref);
          if (!alias) {
            alias = ref.charAt(0) + scope + (nextRef++).toString(36);
            aliases.set(ref, alias);
            refs.set(alias, ref);
          }
          return `[${alias}]`;
        })
    );
    revision = capturedRevision;
    for (const ref of refs.keys())
      if (!content.includes(`[${ref}]`)) refs.delete(ref);
    options.onCapture?.(content);
    return { content };
  }

  async function handle(
    call: UILensToolCall,
    execution: PageActionExecutionOptions = {}
  ) {
    const signal = execution.signal
      ? AbortSignal.any([execution.signal, lifetime.signal])
      : lifetime.signal;
    if (
      signal.aborted ||
      (execution.expiresAt !== undefined && Date.now() >= execution.expiresAt)
    )
      return { status: 'cancelled' };
    if (busy) return { status: 'busy' };
    busy = true;
    try {
      if (call.tool === 'getPageContext') return capture();
      if (call.tool === 'actOnPage' && !options.allowActions)
        return { status: 'readonly' };
      if (call.tool === 'inspectPageDetails' && !options.inspectDetails)
        return { status: 'unavailable', items: [] };
      if (!revision) return { status: 'stale_target' };
      if (!isRecord(call.input)) return { status: 'unsupported' };

      if (call.tool === 'inspectPageDetails') {
        const requested = call.input.refs;
        if (
          !Array.isArray(requested) ||
          !requested.length ||
          requested.length > 12
        )
          return { status: 'unsupported' };
        const detailAliases = new Map<string, string>();
        for (const alias of requested as unknown[]) {
          const ref = typeof alias === 'string' ? refs.get(alias) : undefined;
          if (!ref?.startsWith('d') || typeof alias !== 'string')
            return { status: 'stale_target', items: [] };
          detailAliases.set(ref, alias);
        }
        const details = await lens.inspectPageDetails(
          { revision, refs: [...detailAliases.keys()] },
          { ...execution, signal }
        );
        return {
          ...details,
          items: details.items.map((item) => ({
            ...item,
            ref: detailAliases.get(item.ref) ?? item.ref,
          })),
        };
      }

      if (call.tool === 'actOnPage') {
        const action = pageAction(call.input, revision, refs);
        if (!action) return { status: 'stale_target' };
        revision = undefined;
        refs.clear();
        return await lens.act(action, { ...execution, signal });
      }

      return { status: 'unsupported' };
    } catch {
      return { error: 'The browser could not run the tool.' };
    } finally {
      busy = false;
    }
  }

  const disconnect =
    typeof connection === 'function'
      ? connection(handle)
      : connectSocket(connection, handle, options.onConnectionChange);

  return () => {
    if (lifetime.signal.aborted) return;
    lifetime.abort();
    refs.clear();
    revision = undefined;
    disconnect();
  };
}
