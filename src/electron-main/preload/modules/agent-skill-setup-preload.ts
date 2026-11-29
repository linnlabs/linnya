import type { IpcRenderer } from 'electron';
import {
  AGENT_SKILL_SETUP_INSTALL_CHANNEL,
  AGENT_SKILL_SETUP_READ_CHANNEL,
  type AgentSkillTargetId,
} from '@app/schemas/agent-skill';

/** 设置页读取与安装外部 Agent 的 Linnya 技能；返回值由 Renderer 用同一份 Schema 解析。 */
export function buildAgentSkillSetupPreloadApi(ipcRenderer: Pick<IpcRenderer, 'invoke'>) {
  return {
    read: (): Promise<unknown> => ipcRenderer.invoke(AGENT_SKILL_SETUP_READ_CHANNEL),
    install: (id: AgentSkillTargetId): Promise<unknown> => ipcRenderer.invoke(AGENT_SKILL_SETUP_INSTALL_CHANNEL, id),
  };
}
