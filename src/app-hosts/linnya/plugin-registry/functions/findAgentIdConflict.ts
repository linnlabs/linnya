import type { PluginBackendContribution } from '../types';

/** 稳定 ID 也会存入记录。登记时核对归属，停用期间也不能把历史身份让给另一个贡献。 */
export function findAgentIdConflict(incoming: PluginBackendContribution, registered: Iterable<PluginBackendContribution>) {
  if (!incoming.agentDefinitions?.length) return;
  const owners = new Map<string, string>();
  for (const plugin of registered) {
    for (const agent of plugin.agentDefinitions ?? []) owners.set(agent.id, plugin.meta.id);
  }
  for (const agent of incoming.agentDefinitions) {
    const owner = owners.get(agent.id);
    if (owner !== undefined) return { id: agent.id, owner };
    owners.set(agent.id, incoming.meta.id);
  }
}
