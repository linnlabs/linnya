import type { ProjectAgentEntry } from '@linnya/plugin-host-contract/backend/projectReadRuntime';
import type { AgentDefinition } from '../../../agent-registry/types';

export function projectAgentEntries(definitions: readonly AgentDefinition[]): ProjectAgentEntry[] {
  return definitions.map(definition => ({
    id: definition.id,
    displayName: definition.displayName?.trim() || definition.description.trim() || definition.id,
    assignable: !definition.internal && !definition.newRunUnavailableReason && definition.assignable !== false,
  }));
}
