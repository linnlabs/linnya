/** Chromium 的瞬时激活会保留到后续定时器，只在点击或键盘事件实际分发期间接纳操作。 */
export function observeUserActions() {
  let current: Event | undefined;
  const capture = (event: Event) => { current = event; };
  for (const type of ['click', 'keydown']) window.addEventListener(type, capture, { capture: true });
  return () => Boolean(current?.isTrusted && current.eventPhase !== Event.NONE && navigator.userActivation.isActive);
}
