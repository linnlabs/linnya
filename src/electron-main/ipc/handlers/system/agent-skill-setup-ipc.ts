/** 外部 Agent 的 Linnya 技能：读取各家安装状态与安装。读写规则归 desktop-capabilities/agent-skill-setup。 */
import os from 'node:os';
import { ipcMain } from 'electron';
import {
  AGENT_SKILL_SETUP_INSTALL_CHANNEL,
  AGENT_SKILL_SETUP_READ_CHANNEL,
  AgentSkillInstallResultSchema,
  AgentSkillSetupViewSchema,
  AgentSkillTargetIdSchema,
} from '@app/schemas/agent-skill';
import { createAgentSkillSetup } from '../../../desktop-capabilities/agent-skill-setup/agentSkillSetup.js';

export function registerAgentSkillSetupHandlers(): void {
  const setup = createAgentSkillSetup({ platform: process.platform, homeDirectory: os.homedir() });
  ipcMain.handle(AGENT_SKILL_SETUP_READ_CHANNEL, async () => AgentSkillSetupViewSchema.parse(await setup.read()));
  ipcMain.handle(AGENT_SKILL_SETUP_INSTALL_CHANNEL, async (_event, rawId: unknown) =>
    AgentSkillInstallResultSchema.parse(await setup.install(AgentSkillTargetIdSchema.parse(rawId))));
}
