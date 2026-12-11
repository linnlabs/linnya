import { containsWithControlledPopups } from '@linnya/renderer-ui';
import { onBeforeUnmount, onMounted } from 'vue';

type Press = 'mousedown' | 'pointerdown';
type Listener = (target: Node) => void;
const listeners: Record<Press, Set<Listener>> = { mousedown: new Set(), pointerdown: new Set() };
function dispatch(type: Press, event: Event) {
  if (!(event.target instanceof Node)) return;
  for (const listener of [...listeners[type]]) listener(event.target);
}
const handlers = {
  mousedown: (event: Event) => dispatch('mousedown', event),
  pointerdown: (event: Event) => dispatch('pointerdown', event),
};

export function useBasePopoverPress(options: {
  active?: () => boolean;
  boundaries?: () => readonly (Element | null | undefined)[];
  keepOpen?: (target: Node) => boolean;
  onOutside: () => void;
  type?: Press;
}): void {
  const type = options.type ?? 'mousedown';
  function handle(target: Node) {
    if (options.active?.() === false) return;
    if (options.boundaries?.().some(el => el && containsWithControlledPopups(el, target))) return;
    if (!options.keepOpen?.(target)) options.onOutside();
  }
  onMounted(() => {
    if (!listeners[type].size) document.addEventListener(type, handlers[type], true);
    listeners[type].add(handle);
  });
  onBeforeUnmount(() => {
    listeners[type].delete(handle);
    if (!listeners[type].size) document.removeEventListener(type, handlers[type], true);
  });
}
