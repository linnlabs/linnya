import type { AgentSkillInstallResult, AgentSkillSetupView, AgentSkillTargetId } from '@app/schemas/agent-skill';

export interface AgentSkillSetupGateway {
  read(): Promise<AgentSkillSetupView>;
  install(id: AgentSkillTargetId): Promise<AgentSkillInstallResult>;
}
