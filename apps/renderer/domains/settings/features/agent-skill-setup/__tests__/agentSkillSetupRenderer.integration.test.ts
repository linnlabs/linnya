import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, describe, expect, it } from 'vitest';
import type { AgentSkillSetupView, AgentSkillTargetId } from '@app/schemas/agent-skill';

import type { AgentSkillSetupGateway } from '../definitions/agentSkillSetupGateway';
import { buildAgentSetupCommand, presentAgentSkillRow } from '../functions/presentAgentSkillSetup';
import { installAgentSkill, loadAgentSkillSetup } from '../orchestration/agentSkillSetupActions';
import { useAgentSkillSetupStore } from '../store/agentSkillSetupStore';

type AgentRow = AgentSkillSetupView['agents'][number];

function view(states: Partial<Record<AgentSkillTargetId, Pick<AgentRow, 'detected' | 'state'>>> = {}): AgentSkillSetupView {
  const row = (id: AgentSkillTargetId, label: string): AgentRow => ({
    id,
    label,
    detected: true,
    state: 'missing',
    path: `/home/me/skills/${id}/SKILL.md`,
    ...states[id],
  });
  return {
    entry: { path: '/home/me/.linnya/bin/linnya', available: true },
    agents: [row('claude-code', 'Claude Code'), row('codex', 'Codex'), row('antigravity', 'Antigravity')],
  };
}

/** 页面上每一行显示的状态与按钮，按设置页实际的呈现规则算。 */
function rows(): readonly (readonly [AgentSkillTargetId, string, string | null])[] {
  return (useAgentSkillSetupStore().view?.agents ?? []).map(agent => {
    const presentation = presentAgentSkillRow(agent);
    return [agent.id, presentation.status, presentation.action] as const;
  });
}

describe('设置页外部 Agent：读取、安装与每一行给不给按钮', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
  });

  it('没装过的给安装，旧版给更新；已是最新、用户改过、这台电脑上没有的 Agent 都不给按钮', async () => {
    const gateway: AgentSkillSetupGateway = {
      read: () => Promise.resolve(view({
        'claude-code': { detected: true, state: 'outdated' },
        codex: { detected: true, state: 'modified' },
        antigravity: { detected: false, state: 'missing' },
      })),
      install: () => Promise.reject(new Error('not used')),
    };

    await loadAgentSkillSetup(gateway);

    expect(useAgentSkillSetupStore().loadState).toBe('ready');
    expect(rows()).toEqual([
      ['claude-code', 'settings.agentSkill.state.outdated', 'update'],
      ['codex', 'settings.agentSkill.state.modified', null],
      ['antigravity', 'settings.agentSkill.state.notDetected', null],
    ]);
  });

  it('安装成功后那一行变成已安装；安装期间不接受第二次点击', async () => {
    const installs: AgentSkillTargetId[] = [];
    let finishInstall: (() => void) | undefined;
    const gateway: AgentSkillSetupGateway = {
      read: () => Promise.resolve(view()),
      install: id => new Promise(resolve => {
        installs.push(id);
        finishInstall = () => resolve({ outcome: 'installed', view: view({ [id]: { detected: true, state: 'current' } }) });
      }),
    };
    await loadAgentSkillSetup(gateway);
    expect(rows()[0]).toEqual(['claude-code', 'settings.agentSkill.state.missing', 'install']);

    const first = installAgentSkill('claude-code', gateway);
    await installAgentSkill('codex', gateway);
    expect(installs).toEqual(['claude-code']);
    expect(useAgentSkillSetupStore().installing).toBe('claude-code');

    finishInstall?.();
    await first;

    expect(useAgentSkillSetupStore().installing).toBeUndefined();
    expect(rows()).toEqual([
      ['claude-code', 'settings.agentSkill.state.current', null],
      ['codex', 'settings.agentSkill.state.missing', 'install'],
      ['antigravity', 'settings.agentSkill.state.missing', 'install'],
    ]);
  });

  it('写不进技能目录时记下是哪一家失败，原有状态不变，可以再试', async () => {
    let writable = false;
    const gateway: AgentSkillSetupGateway = {
      read: () => Promise.resolve(view()),
      install: id => (writable
        ? Promise.resolve({ outcome: 'installed' as const, view: view({ [id]: { detected: true, state: 'current' } }) })
        : Promise.reject(new Error('EACCES'))),
    };
    await loadAgentSkillSetup(gateway);

    await installAgentSkill('codex', gateway);

    const store = useAgentSkillSetupStore();
    expect(store.installFailed).toBe('codex');
    expect(store.installing).toBeUndefined();
    expect(rows()[1]).toEqual(['codex', 'settings.agentSkill.state.missing', 'install']);

    writable = true;
    await installAgentSkill('codex', gateway);

    expect(store.installFailed).toBeUndefined();
    expect(rows()[1]).toEqual(['codex', 'settings.agentSkill.state.current', null]);
  });

  it('读取失败时进入失败状态，重试成功后恢复', async () => {
    let available = false;
    const gateway: AgentSkillSetupGateway = {
      read: () => (available ? Promise.resolve(view()) : Promise.reject(new Error('ipc unavailable'))),
      install: () => Promise.reject(new Error('not used')),
    };

    await loadAgentSkillSetup(gateway);
    expect(useAgentSkillSetupStore().loadState).toBe('failed');
    expect(useAgentSkillSetupStore().view).toBeUndefined();

    available = true;
    await loadAgentSkillSetup(gateway);
    expect(useAgentSkillSetupStore().loadState).toBe('ready');
  });

  it('提示词里的命令用本机真实路径，路径带空格时加引号', () => {
    expect(buildAgentSetupCommand('/home/me/.linnya/bin/linnya')).toBe('/home/me/.linnya/bin/linnya agent-setup skill');
    expect(buildAgentSetupCommand('D:\\Li Hua\\.linnya\\bin\\linnya.cmd'))
      .toBe('"D:\\Li Hua\\.linnya\\bin\\linnya.cmd" agent-setup skill');
  });
});
