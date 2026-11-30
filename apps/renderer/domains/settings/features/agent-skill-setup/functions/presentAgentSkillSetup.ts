import type { AgentSkillSetupView } from '@app/schemas/agent-skill';
import type { SettingsMessageKey } from '../../../definitions/settingsMessages';

type AgentSkillRow = AgentSkillSetupView['agents'][number];

/**
 * 一行 Agent 的状态文字与可做的动作。已是当前版本或用户改过时不给按钮。
 * 这台电脑上没找到的 Agent 也不给按钮：往不存在的配置目录里写技能只会留下没人读的文件，
 * 这类用户走“复制提示词”。
 */
export function presentAgentSkillRow(agent: AgentSkillRow): {
  readonly status: SettingsMessageKey;
  readonly action: 'install' | 'update' | null;
} {
  switch (agent.state) {
    case 'missing':
      return agent.detected
        ? { status: 'settings.agentSkill.state.missing', action: 'install' }
        : { status: 'settings.agentSkill.state.notDetected', action: null };
    case 'outdated':
      return { status: 'settings.agentSkill.state.outdated', action: 'update' };
    case 'current':
      return { status: 'settings.agentSkill.state.current', action: null };
    case 'modified':
      return { status: 'settings.agentSkill.state.modified', action: null };
  }
}

/**
 * 提示词里那条命令。路径带空格时加引号；Windows 的用户名常带空格。
 * 用本机的真实路径而不是 `~` 或 `%USERPROFILE%`，各家 Agent 用的 shell 不同，变量不一定会展开。
 */
export function buildAgentSetupCommand(entryPath: string): string {
  const quoted = /\s/u.test(entryPath) ? `"${entryPath}"` : entryPath;
  return `${quoted} agent-setup skill`;
}
