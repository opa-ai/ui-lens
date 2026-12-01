import {
  isRecord,
  isToolName,
  readMessage,
  type UILensToolCall,
} from './tool-connection';

interface Socket {
  send(data: string): number | void;
  close(code?: number, reason?: string): void;
}

/** A loopback bridge for a single paired tab. The server options work with Bun.serve. */
export function createUILensBridge(
  options: {
    port?: number;
    timeoutMs?: number;
    fetch?: (request: Request) => Response | Promise<Response>;
  } = {}
) {
  const port = options.port ?? 4818;
  const timeoutMs = options.timeoutMs ?? 30_000;
  if (!Number.isInteger(port) || port < 1 || port > 65_535)
    throw new RangeError('Choose a loopback port from 1 to 65535.');
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 120_000)
    throw new RangeError('Choose a timeout from 1 to 120000ms.');
  const origin = `http://127.0.0.1:${port}`;
  const pairingCode = crypto.randomUUID();
  let tab: Socket | undefined;
  let pending:
    | {
        requestId: string;
        timer: ReturnType<typeof setTimeout>;
        resolve: (response: Response) => void;
        cleanup: () => void;
      }
    | undefined;

  function reply(result: unknown, status = 200) {
    if (!pending) return;
    const { timer, resolve, cleanup } = pending;
    pending = undefined;
    clearTimeout(timer);
    cleanup();
    resolve(Response.json(result, { status }));
  }

  function callTab(call: UILensToolCall, signal: AbortSignal) {
    if (signal.aborted) return new Response(null, { status: 408 });
    const socket = tab;
    if (!socket)
      return Response.json({ error: 'Open the paired tab.' }, { status: 503 });
    if (pending)
      return Response.json(
        { error: 'Wait for the active tool call.' },
        { status: 409 }
      );

    const requestId = crypto.randomUUID();
    const expiresAt = Date.now() + timeoutMs;
    return new Promise<Response>((resolve) => {
      function cancel(status: number, error: string) {
        if (pending?.requestId !== requestId) return;
        reply({ error }, status);
        try {
          socket?.send(JSON.stringify({ requestId, cancel: true }));
        } catch {
          // A disconnected tab also cancels its pending operation.
        }
      }
      const abort = () => cancel(408, 'Request cancelled.');
      pending = {
        requestId,
        resolve,
        timer: setTimeout(() => cancel(504, 'Browser timed out.'), timeoutMs),
        cleanup: () => signal.removeEventListener('abort', abort),
      };
      signal.addEventListener('abort', abort, { once: true });
      try {
        if (
          socket.send(JSON.stringify({ requestId, ...call, expiresAt })) === 0
        )
          reply({ error: 'Browser disconnected.' }, 503);
      } catch {
        reply({ error: 'Browser disconnected.' }, 503);
      }
    });
  }

  return {
    origin,
    pairingCode,
    serverOptions: {
      hostname: '127.0.0.1',
      port,
      idleTimeout: Math.max(5, Math.ceil(timeoutMs / 1000) + 5),
      maxRequestBodySize: 32_000,
      async fetch(
        request: Request,
        server: { upgrade(request: Request): boolean }
      ) {
        const url = new URL(request.url);
        const requestOrigin = request.headers.get('Origin');
        if (
          url.origin !== origin ||
          (requestOrigin && requestOrigin !== origin)
        )
          return new Response(null, { status: 403 });
        if (url.pathname === '/bridge') {
          if (
            request.headers.get('Origin') !== origin ||
            url.searchParams.get('pair') !== pairingCode
          )
            return new Response(null, { status: 403 });
          if (tab)
            return new Response('A tab is already connected.', { status: 409 });
          if (server.upgrade(request)) return;
          return new Response('Expected a WebSocket upgrade.', { status: 426 });
        }

        if (url.pathname === '/tool' && request.method === 'POST') {
          if (request.headers.get('Authorization') !== `Bearer ${pairingCode}`)
            return new Response(null, { status: 401 });

          const body: unknown = await request.json().catch(() => null);
          if (
            !isRecord(body) ||
            !isToolName(body.tool) ||
            !isRecord(body.input)
          )
            return Response.json(
              { error: 'Invalid tool or input.' },
              { status: 400 }
            );
          return callTab(
            { tool: body.tool, input: body.input },
            request.signal
          );
        }

        return (
          options.fetch?.(request) ??
          new Response('Not found.', { status: 404 })
        );
      },
      websocket: {
        maxPayloadLength: 128_000,
        idleTimeout: 0,
        open(socket: Socket) {
          if (tab) socket.close(1008, 'A tab is already connected.');
          else tab = socket;
        },
        message(socket: Socket, data: unknown) {
          if (socket !== tab || !pending || typeof data !== 'string') return;
          const response = readMessage(data);
          if (response?.requestId !== pending.requestId) return;
          if (!('result' in response))
            reply({ error: 'Invalid browser response.' }, 502);
          else reply(response.result);
        },
        close(socket: Socket) {
          if (socket !== tab) return;
          tab = undefined;
          reply({ error: 'Browser disconnected.' }, 503);
        },
      },
    },
  };
}
