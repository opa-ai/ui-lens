import { expect, test } from 'bun:test';
import { createPageScreenshotTool } from './page-screenshot';

const image = {
  mimeType: 'image/png' as const,
  data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=',
};

test('exposes screenshot bytes as typed image content for image-capable models', async () => {
  const captureViewport = () => Promise.resolve(image);
  expect(
    createPageScreenshotTool({ supportsImageInput: false, captureViewport })
  ).toBeUndefined();

  const tool = createPageScreenshotTool({
    supportsImageInput: true,
    captureViewport,
  });
  const result = await tool?.execute({ reason: 'Read the chart annotation' });
  expect(result?.content).toContainEqual({ type: 'image', ...image });
});

test('returns text-only feedback for oversized captures and canceled requests', async () => {
  const controller = new AbortController();
  let calls = 0;
  const tool = createPageScreenshotTool({
    supportsImageInput: true,
    captureViewport: () => {
      calls++;
      return Promise.resolve({ ...image, data: image.data.repeat(30000) });
    },
  });
  const args = { reason: 'Read the chart annotation' };
  const result = await tool?.execute(args);
  expect(result?.content.map((part) => part.type)).toEqual(['text']);

  controller.abort();
  expect(await tool?.execute(args, controller.signal)).toEqual(result);
  expect(calls).toBe(1);
});

test('declines malformed tool arguments before requesting a viewport', async () => {
  let captures = 0;
  const tool = createPageScreenshotTool({
    supportsImageInput: true,
    captureViewport: () => {
      captures++;
      return Promise.resolve(image);
    },
  });
  for (const input of [null, {}, { reason: 3 }, { reason: ' ' }]) {
    expect(
      (await tool?.execute(input))?.content.map((part) => part.type)
    ).toEqual(['text']);
  }
  expect(captures).toBe(0);
});
