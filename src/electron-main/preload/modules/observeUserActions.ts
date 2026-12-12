/** Chromium 的瞬时激活会保留到后续定时器，只在点击或键盘事件实际分发期间接纳操作。 */
export function observeUserActions(mode: 'observe' | 'consumeActivation' = 'observe') {
  let current: Event | undefined;
  const capture = (event: Event) => { current = event; };
  for (const type of ['click', 'keydown']) window.addEventListener(type, capture, { capture: true });
  return () => {
    if (!current?.isTrusted || current.eventPhase === Event.NONE || !navigator.userActivation.isActive) return false;
    if (mode === 'consumeActivation') {
      if (current.type === 'keydown' && (!(current instanceof KeyboardEvent) || current.repeat
        || (current.key !== 'Enter' && current.key !== ' '))) return false;
      current = undefined;
    }
    return true;
  };
}
