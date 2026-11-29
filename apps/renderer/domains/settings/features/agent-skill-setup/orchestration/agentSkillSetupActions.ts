import type { AgentSkillTargetId } from '@app/schemas/agent-skill';
import type { AgentSkillSetupGateway } from '../definitions/agentSkillSetupGateway';
import { agentSkillSetupGateway } from '../infrastructure/agentSkillSetupGateway';
import { useAgentSkillSetupStore } from '../store/agentSkillSetupStore';

/** 进入页面时读一次各家的安装情况；用户可能刚在别处装过或改过，所以每次进入都重读。 */
export async function loadAgentSkillSetup(gateway: AgentSkillSetupGateway = agentSkillSetupGateway): Promise<void> {
  const store = useAgentSkillSetupStore();
  store.beginLoad();
  try {
    store.loadSucceeded(await gateway.read());
  } catch {
    store.loadFailed();
  }
}

/**
 * 安装或更新一家的技能。结果直接体现在那一行的状态上：
 * 发现用户改过的副本时不覆盖，那一行会显示“你改过这份技能”。
 */
export async function installAgentSkill(
  id: AgentSkillTargetId,
  gateway: AgentSkillSetupGateway = agentSkillSetupGateway,
): Promise<void> {
  const store = useAgentSkillSetupStore();
  if (store.installing) return;
  store.beginInstall(id);
  try {
    store.installSucceeded((await gateway.install(id)).view);
  } catch {
    store.installFailedFor(id);
  }
}
