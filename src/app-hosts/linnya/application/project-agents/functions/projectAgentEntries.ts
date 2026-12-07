import type { ProjectAgentEntry } from '@linnya/plugin-host-contract/backend/projectReadRuntime';
import type { AgentDefinition } from '../../../agent-registry/types';

export function projectAgentEntries(definitions: readonly AgentDefinition[]): ProjectAgentEntry[] {
  const entries = new Map<string, ProjectAgentEntry>();
  for (const definition of definitions) {
    // 运行入口按稳定 ID 取首个登记项。目录与写入必须指向同一个定义，即使旧贡献用了相同 ID。
    if (entries.has(definition.id)) continue;
    entries.set(definition.id, {
      id: definition.id,
      displayName: definition.displayName?.trim() || definition.description.trim() || definition.id,
      assignable: !definition.internal && !definition.newRunUnavailableReason && definition.assignable !== false,
    });
  }
  return [...entries.values()];
}
