export type UILensToolName =
  | 'getPageContext'
  | 'inspectPageDetails'
  | 'actOnPage';

export interface UILensToolCall {
  tool: UILensToolName;
  input: unknown;
}

export interface UILensPairing {
  origin: string;
  pairingCode: string;
}

export interface UILensToolOptions {
  allowActions?: boolean;
  inspectDetails?: boolean;
}

export function isToolName(tool: unknown): tool is UILensToolName {
  return (
    tool === 'getPageContext' ||
    tool === 'inspectPageDetails' ||
    tool === 'actOnPage'
  );
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function readMessage(
  message: string
): Record<string, unknown> | undefined {
  try {
    const value: unknown = JSON.parse(message);
    if (isRecord(value)) return value;
  } catch {
    return undefined;
  }
}

export function bridgeUrl(origin: string, path: string) {
  const url = new URL(path, origin);
  const loopback =
    url.hostname === '127.0.0.1' ||
    url.hostname === 'localhost' ||
    url.hostname === '[::1]';
  if (
    url.username ||
    url.password ||
    (url.protocol !== 'https:' && !(loopback && url.protocol === 'http:'))
  )
    throw new TypeError('Use HTTPS or a loopback address for UI Lens pairing.');
  return url;
}
