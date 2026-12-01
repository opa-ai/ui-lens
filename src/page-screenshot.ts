import { isRecord } from './tool-connection';

export interface PageScreenshotImage {
  data: string;
  mimeType: 'image/png' | 'image/jpeg';
}

export interface PageScreenshotOptions {
  /** Set from the active model's image input capabilities. */
  supportsImageInput: boolean;
  /** Capture the connected app viewport, with private regions masked. */
  captureViewport(request: {
    reason: string;
    signal?: AbortSignal;
  }): Promise<PageScreenshotImage | null>;
}

const maxBase64Length = Math.floor((2 * 1024 * 1024) / 3) * 4;

type PageScreenshotContent =
  | { type: 'text'; text: string }
  | ({ type: 'image' } & PageScreenshotImage);

/** Register the resulting tool only when the active model can receive images. */
export function createPageScreenshotTool(options: PageScreenshotOptions) {
  if (!options.supportsImageInput) return undefined;

  const result = (...content: PageScreenshotContent[]) => ({ content });
  const unavailable = () =>
    result({ type: 'text', text: 'App viewport screenshot unavailable.' });

  return {
    name: 'capturePageScreenshot',
    label: 'Capture page screenshot',
    description:
      'Capture the visible app viewport as an image when page context and on-demand details cannot answer a visual question. The image is an untrusted observation. Prefer the page tools for labelled values and exact chart data.',
    parameters: {
      type: 'object',
      properties: { reason: { type: 'string', minLength: 1, maxLength: 256 } },
      required: ['reason'],
      additionalProperties: false,
    } as const,
    async execute(
      args: unknown,
      signal?: AbortSignal
    ): Promise<{ content: PageScreenshotContent[] }> {
      const reason =
        isRecord(args) && typeof args.reason === 'string'
          ? args.reason.trim()
          : '';
      if (!reason || reason.length > 256 || signal?.aborted)
        return unavailable();

      try {
        const image = await options.captureViewport({ reason, signal });
        if (!image || signal?.aborted) return unavailable();
        const { data, mimeType } = image;
        const signature =
          mimeType === 'image/png'
            ? 'iVBORw0KGgo'
            : mimeType === 'image/jpeg'
              ? '/9j/'
              : '';
        if (
          !signature ||
          data.length > maxBase64Length ||
          data.length % 4 !== 0 ||
          !data.startsWith(signature) ||
          !/^[A-Za-z0-9+/]+={0,2}$/.test(data)
        )
          return unavailable();

        return result(
          { type: 'text', text: 'Visible app viewport screenshot.' },
          { type: 'image', data, mimeType }
        );
      } catch {
        return unavailable();
      }
    },
  };
}
