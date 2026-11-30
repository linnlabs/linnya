import { AgentSkillInstallResultSchema, AgentSkillSetupViewSchema } from '@app/schemas/agent-skill';
import type { AgentSkillSetupGateway } from '../definitions/agentSkillSetupGateway';

export const agentSkillSetupGateway: AgentSkillSetupGateway = {
  async read() {
    return AgentSkillSetupViewSchema.parse(await window.electronAPI.agentSkillSetup.read());
  },
  async install(id) {
    return AgentSkillInstallResultSchema.parse(await window.electronAPI.agentSkillSetup.install(id));
  },
};
