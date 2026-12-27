import type { RunCustomAgentsPort } from '../definitions/runCustomAgents';

let registeredPort: RunCustomAgentsPort | null = null;

export function registerRunCustomAgentsPort(port: RunCustomAgentsPort): void {
  registeredPort = port;
}

/** 未装配（夹具、独立预览）时为 null，不显示卡片。 */
export function findRunCustomAgentsPort(): RunCustomAgentsPort | null {
  return registeredPort;
}
