import { TEXT_SESSION_CONTROL_ATTRIBUTE } from '../definitions/textSessionControl';

export function isTextSessionControl(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest(`[${TEXT_SESSION_CONTROL_ATTRIBUTE}]`) !== null;
}
