import type { ScheduledTaskAgent } from '@app/schemas/scheduled-tasks';
import { parseCustomAgentDefinitionId } from '../../../agent-registry/userAgentIdentity';
import type { ScheduledTaskPorts } from '../definitions/scheduledTaskRuntime';

type AgentPorts = Pick<ScheduledTaskPorts, 'customAgent'>;

/** 任务现在能不能用它选的 Agent，以及这个 Agent 自己固定的模型；内置 Agent 总是可用，也没有固定模型。 */
function readTaskAgent(ports: AgentPorts, agent: ScheduledTaskAgent): { available: boolean; fixedModelId: string | null } {
  const customAgentId = parseCustomAgentDefinitionId(agent);
  if (customAgentId === undefined) return { available: true, fixedModelId: null };
  const customAgent = ports.customAgent(customAgentId);
  return { available: customAgent !== null, fixedModelId: customAgent?.fixedModelId ?? null };
}

export function isTaskAgentAvailable(ports: AgentPorts, agent: ScheduledTaskAgent): boolean {
  return readTaskAgent(ports, agent).available;
}

/** 这个任务现在运行会用哪个模型：Agent 自己固定的，再到任务指定的，再到设置里的默认模型。 */
export function resolveScheduledTaskModel(
  ports: AgentPorts & Pick<ScheduledTaskPorts, 'defaultModel'>,
  task: { readonly agent: ScheduledTaskAgent; readonly model_config_id: string | null },
): string | null {
  return readTaskAgent(ports, task.agent).fixedModelId ?? task.model_config_id ?? ports.defaultModel();
}
