export interface ViewportBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}
export interface ElementContext {
  tag: string;
  role?: string;
  label: string;
  text: string;
  bounds: ViewportBounds;
}
export interface PageInteraction {
  selection?: {
    text: string;
    observedAt: string;
    source: ElementContext;
    bounds: ViewportBounds[];
    truncated: boolean;
  };
  hoveredElement?: ElementContext & { observedAt: string };
  pointer?: {
    x: number;
    y: number;
    viewportWidth: number;
    viewportHeight: number;
    pointerType: string;
    observedAt: string;
  };
}
export interface PageSnapshot {
  capturedAt: string;
  revision: string;
  url: string;
  title: string;
  content: string;
  truncated: boolean;
  interaction?: PageInteraction;
  /** Host-only compatibility view. References are serialized in content. */
  targets?: ActionTarget[];
  detailRefs?: string[];
}
export type ActionKind = 'fill' | 'select' | 'click' | 'drag' | 'scroll';
export type ScrollDirection = 'up' | 'down' | 'left' | 'right';
export interface ActionTargetHint {
  action: 'drop' | 'scroll';
  label: string;
}
export interface ActionTarget {
  ref: string;
  action: ActionKind | 'drop';
  label: string;
  context: string;
  choices?: { label: string; value: string }[];
  scrollDirections?: ScrollDirection[];
}
export type PageAction = { revision: string; ref: string } & (
  | { action: 'click' }
  | { action: 'fill' | 'select'; value: string }
  | { action: 'drag'; destinationRef: string }
  | { action: 'scroll'; direction: ScrollDirection }
);
export interface PageActionExecutionOptions {
  signal?: AbortSignal;
  expiresAt?: number;
}
export type InteractionPolicy =
  | { mode: 'readonly' }
  | ({ root: HTMLElement; actions: readonly ActionKind[] } & (
      | { mode: 'allow' }
      | {
          mode: 'confirm';
          confirm: (
            proposal: Readonly<
              ActionTarget & {
                value?: string;
                direction?: ScrollDirection;
                destination?: Readonly<Pick<ActionTarget, 'ref' | 'label'>>;
              }
            >
          ) => Promise<boolean>;
        }
    ));
export interface PageDetailResult {
  status: 'ok' | 'stale_target' | 'unavailable';
  items: {
    ref: string;
    label?: string;
    status: 'observed' | 'not_revealed' | 'stale_target';
    text?: string;
  }[];
}
export interface PageContextOptions {
  /** Mount the local, in-memory capture inspector while the client is started. */
  debug?: boolean;
  /** Advertise tooltip triggers for on-demand inspection. */
  inspectDetails?: boolean;
  /** Show an in-page pointer for approved actions. */
  showActionCursor?: boolean;
  /** Maximum compact Markdown tokens. Omit to use the normal bounded capture. */
  maxTokens?: number;
  /** Synchronous tokenizer for the consuming model. Defaults to a conservative UTF-8 byte bound. */
  countTokens?: (content: string) => number;
  interaction?: InteractionPolicy;
  /** Selectors for assistant chrome: entering it preserves the last page interaction. */
  ignoreSelectors?: string[];
  /** Selectors for private regions. Interactions there are never captured. */
  excludeSelectors?: string[];
  /** Selectors that omit field values while retaining labels and control states. */
  excludeValueSelectors?: string[];
  /** Expire interaction hints after this duration. Defaults to five minutes. */
  interactionMaxAgeMs?: number;
}
