import { expect, mock, test } from 'bun:test';
import { createUILensBridge, createUILensTools, connectUILens } from './index';
import type { UILensBrowserTransport } from './index';
import type { PageAction } from './types';

function mockLens() {
  return {
    captureForModel: (
      ...[, transform = (text: string) => text]: [
        root?: Element,
        transform?: (text: string) => string,
      ]
    ) => ({
      revision: crypto.randomUUID(),
      content: transform('# Dispatch\n- [e1] fill Cartons: 4'),
    }),
    act: mock<(action: PageAction) => Promise<{ status: 'dispatched' }>>(() =>
      Promise.resolve({ status: 'dispatched' as const })
    ),
    inspectPageDetails: () =>
      Promise.resolve({ status: 'ok' as const, items: [] }),
  };
}

function mockTab(lens: ReturnType<typeof mockLens>, allowActions = false) {
  let receive!: Parameters<UILensBrowserTransport>[0];
  const stop = connectUILens(
    lens,
    (handle) => {
      receive = handle;
      return () => undefined;
    },
    { allowActions }
  );
  return { receive, stop };
}

test('requires browser opt-in even when the harness advertises actions', async () => {
  const lens = mockLens();
  const tab = mockTab(lens);
  try {
    expect(Object.keys(createUILensTools(tab.receive))).toEqual([
      'getPageContext',
    ]);
    const tools = createUILensTools(tab.receive, { allowActions: true });
    expect(
      await tools.actOnPage?.execute({ action: 'fill', ref: 'e1', value: '8' })
    ).toEqual({ status: 'readonly' });
    expect(lens.act).not.toHaveBeenCalled();
  } finally {
    tab.stop();
  }
});

test('keeps revisions private and does not reuse refs after a read or reconnect', async () => {
  const lens = mockLens();
  const tab = mockTab(lens, true);
  const read = async (receive: typeof tab.receive) => {
    const result = (await receive({ tool: 'getPageContext', input: {} })) as {
      content: string;
    };
    expect(result).not.toHaveProperty('revision');
    const ref = result.content.match(/\[(e[0-9a-z]+)\]/)?.[1];
    if (!ref) throw new Error('Missing advertised ref');
    return ref;
  };
  const fill = (receive: typeof tab.receive, ref: string) =>
    receive({ tool: 'actOnPage', input: { action: 'fill', ref, value: '8' } });

  try {
    const before = await read(tab.receive);
    const fresh = await read(tab.receive);
    expect(await fill(tab.receive, before)).toEqual({ status: 'stale_target' });
    expect(lens.act).not.toHaveBeenCalled();
    expect(await fill(tab.receive, fresh)).toEqual({ status: 'dispatched' });
    expect(lens.act.mock.calls[0]?.[0]).toMatchObject({
      ref: 'e1',
      value: '8',
    });
    expect(await fill(tab.receive, fresh)).toEqual({ status: 'stale_target' });
    tab.stop();
    expect(await fill(tab.receive, fresh)).toEqual({ status: 'cancelled' });
    const reconnected = mockTab(lens, true);
    try {
      await read(reconnected.receive);
      expect(await fill(reconnected.receive, fresh)).toEqual({
        status: 'stale_target',
      });
    } finally {
      reconnected.stop();
    }
  } finally {
    tab.stop();
  }
});

test('authenticates pairing, correlates replies, and cancels timed-out calls', async () => {
  const { origin, pairingCode, serverOptions } = createUILensBridge({
    timeoutMs: 100,
  });
  const { websocket } = serverOptions;
  const upgrade = mock(() => true);
  const request = (
    token: string = pairingCode,
    requestOrigin?: string,
    signal?: AbortSignal
  ) =>
    serverOptions.fetch(
      new Request(`${origin}/tool`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          ...(requestOrigin && { Origin: requestOrigin }),
        },
        body: JSON.stringify({ tool: 'getPageContext', input: {} }),
        signal,
      }),
      { upgrade }
    );

  expect(() =>
    createUILensTools({ origin: 'http://example.com', pairingCode })
  ).toThrow('Use HTTPS or a loopback address');
  expect((await request('wrong'))?.status).toBe(401);
  expect((await request(pairingCode, 'https://other.example'))?.status).toBe(
    403
  );
  const foreignSocket = new Request(`${origin}/bridge?pair=${pairingCode}`, {
    headers: { Origin: 'https://other.example' },
  });
  expect((await serverOptions.fetch(foreignSocket, { upgrade }))?.status).toBe(
    403
  );
  expect(upgrade).not.toHaveBeenCalled();
  expect((await request())?.status).toBe(503);

  let sent = Promise.withResolvers<string>();
  const socket = {
    send: (data: string) => sent.resolve(data),
    close: () => undefined,
  };
  websocket.open(socket);
  const response = request();
  const { requestId } = JSON.parse(await sent.promise) as { requestId: string };
  websocket.message(
    socket,
    JSON.stringify({ requestId: 'wrong', result: { content: 'wrong' } })
  );
  websocket.message(
    socket,
    JSON.stringify({ requestId, result: { content: 'right' } })
  );
  expect(await (await response)?.json()).toEqual({ content: 'right' });

  sent = Promise.withResolvers<string>();
  const timedOut = request();
  const pending = JSON.parse(await sent.promise) as { requestId: string };
  sent = Promise.withResolvers<string>();
  expect((await timedOut)?.status).toBe(504);
  expect(JSON.parse(await sent.promise) as unknown).toEqual({
    requestId: pending.requestId,
    cancel: true,
  });

  const controller = new AbortController();
  sent = Promise.withResolvers<string>();
  const aborted = request(pairingCode, undefined, controller.signal);
  const active = JSON.parse(await sent.promise) as { requestId: string };
  sent = Promise.withResolvers<string>();
  controller.abort();
  expect((await aborted)?.status).toBe(408);
  expect(JSON.parse(await sent.promise) as unknown).toEqual({
    requestId: active.requestId,
    cancel: true,
  });

  websocket.close(socket);
  expect((await request())?.status).toBe(503);
});
