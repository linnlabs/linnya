import type { DecisionCardPort } from '../definitions/decisionCardPort';

let registeredPort: DecisionCardPort | null = null;

export function registerDecisionCardPort(port: DecisionCardPort): void {
  registeredPort = port;
}

export function findDecisionCardPort(): DecisionCardPort | null {
  return registeredPort;
}
