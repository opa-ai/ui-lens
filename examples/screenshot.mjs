import { writeFile } from 'node:fs/promises';
import { chromium } from '@playwright/test';

// From an installed app, import from '@opa-ai/ui-lens'.
import {
  createPageScreenshotTool,
  SENSITIVE_FIELD_SELECTOR,
} from '../dist/index.js';

const browser = await chromium.launch();
try {
  const page = await browser.newPage({
    viewport: { width: 1280, height: 900 },
  });
  await page.goto('http://127.0.0.1:4818/examples/dispatch.html');
  await page.getByRole('heading', { name: 'Dispatch board' }).waitFor();

  const screenshot = createPageScreenshotTool({
    // In an agent harness, read this from the selected model's capabilities.
    supportsImageInput: true,
    captureViewport: async ({ signal }) => {
      if (signal?.aborted) return null;

      // Mask the whole marked element or region, including the demo assistant.
      const mask = page.locator(
        [
          '[data-ui-lens-exclude]',
          '[data-ui-lens-exclude-value]',
          '[data-ui-lens-ignore]',
          SENSITIVE_FIELD_SELECTOR,
        ].join(', ')
      );
      const bytes = await page.screenshot({
        type: 'png',
        mask: [mask],
        maskColor: '#d9e3e8',
      });
      return { mimeType: 'image/png', data: bytes.toString('base64') };
    },
  });

  const result = await screenshot.execute({
    reason: 'Check how the shipment lanes are arranged on screen.',
  });
  const image = result.content.find((part) => part.type === 'image');
  if (!image) throw new Error(result.content[0]?.text ?? 'Screenshot failed.');

  // Forward result.content through the harness's image input in an agent.
  // For this example, save the image locally when given a path.
  const bytes = Buffer.from(image.data, 'base64');
  const outputPath = process.argv[2];
  if (outputPath) await writeFile(outputPath, bytes);
  console.log(`Received ${image.mimeType} image (${bytes.length} bytes).`);
  if (outputPath) console.log(`Saved ${outputPath}`);
} finally {
  await browser.close();
}
