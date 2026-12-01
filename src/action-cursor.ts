export interface Point {
  x: number;
  y: number;
}

/** A visual cue for approved actions, separate from the user's pointer. */
export function showActionCursor(target: HTMLElement, start: Point) {
  const host = document.createElement('div');
  host.setAttribute('data-ui-lens-ignore', '');
  host.setAttribute('data-ui-lens-action-cursor', '');
  host.setAttribute('aria-hidden', 'true');
  const shadow = host.attachShadow({ mode: 'open' });
  const style = document.createElement('style');
  style.textContent = `
    :host { all: initial; position: fixed; inset: 0; z-index: 2147483647; pointer-events: none; }
    .pointer { position: absolute; top: 0; left: 0; width: 18px; height: 22px; filter: drop-shadow(0 1px 2px #0f172a80); }
    .tip { position: absolute; inset: 0; background: #1d4ed8; clip-path: polygon(0 0, 100% 62%, 56% 68%, 69% 100%, 48% 100%, 35% 73%, 0 92%); }
  `;
  const marker = document.createElement('div');
  marker.className = 'pointer';
  const tip = document.createElement('div');
  tip.className = 'tip';
  marker.append(tip);
  shadow.append(style, marker);
  (target.closest('dialog[open]') ?? document.body).append(host);

  const move = ({ x, y }: Point) => {
    marker.style.transform = `translate(${x}px, ${y}px)`;
  };
  move(start);
  return {
    move,
    finish({ linger = 850, fade = 0 } = {}) {
      setTimeout(() => {
        if (!fade) {
          host.remove();
          return;
        }
        marker.style.transition = `opacity ${fade}ms ease-out`;
        marker.style.opacity = '0';
        setTimeout(() => host.remove(), fade);
      }, linger);
    },
  };
}
