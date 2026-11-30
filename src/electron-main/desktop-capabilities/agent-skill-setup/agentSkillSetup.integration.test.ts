import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildLinnyaAgentSkill } from '@app/schemas/agent-skill';
import { afterEach, describe, expect, it } from 'vitest';

import { createAgentSkillSetup } from './agentSkillSetup';

const temporaryHomes: string[] = [];

afterEach(async () => {
  await Promise.all(temporaryHomes.splice(0).map(home => fs.rm(home, { recursive: true, force: true })));
});

async function createHome(): Promise<string> {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'linnya-agent-skill-setup-'));
  temporaryHomes.push(home);
  return home;
}

describe('设置页外部 Agent：读取与安装技能', () => {
  it('按主目录里的实际情况报告命令入口和各家 Agent，安装后那一家变成已安装', async () => {
    const home = await createHome();
    // 这台机器装了 Claude Code 与 Codex，没装 Antigravity；安装版 Linnya 已发布命令入口。
    await fs.mkdir(path.join(home, '.claude'));
    await fs.mkdir(path.join(home, '.codex'));
    await fs.mkdir(path.join(home, '.linnya', 'bin'), { recursive: true });
    await fs.writeFile(path.join(home, '.linnya', 'bin', 'linnya'), '#!/bin/sh\n');
    const setup = createAgentSkillSetup({ platform: 'darwin', homeDirectory: home });

    const before = await setup.read();

    expect(before.entry).toEqual({ path: path.join(home, '.linnya', 'bin', 'linnya'), available: true });
    expect(before.agents.map(agent => [agent.id, agent.detected, agent.state])).toEqual([
      ['claude-code', true, 'missing'],
      ['codex', true, 'missing'],
      ['antigravity', false, 'missing'],
    ]);

    const installed = await setup.install('claude-code');

    const skillFile = path.join(home, '.claude', 'skills', 'linnya', 'SKILL.md');
    expect(installed.outcome).toBe('installed');
    expect(await fs.readFile(skillFile, 'utf8')).toBe(buildLinnyaAgentSkill());
    expect(installed.view.agents.map(agent => [agent.id, agent.state, agent.path])).toEqual([
      ['claude-code', 'current', skillFile],
      ['codex', 'missing', path.join(home, '.codex', 'skills', 'linnya', 'SKILL.md')],
      ['antigravity', 'missing', path.join(home, '.gemini', 'config', 'skills', 'linnya', 'SKILL.md')],
    ]);
  });

  it('用户改过的技能显示为已修改，再点安装也不覆盖', async () => {
    const home = await createHome();
    const skillFile = path.join(home, '.codex', 'skills', 'linnya', 'SKILL.md');
    await fs.mkdir(path.dirname(skillFile), { recursive: true });
    const edited = `${buildLinnyaAgentSkill()}\nMy own note.\n`;
    await fs.writeFile(skillFile, edited, 'utf8');
    const setup = createAgentSkillSetup({ platform: 'darwin', homeDirectory: home });

    expect((await setup.read()).agents.find(agent => agent.id === 'codex')?.state).toBe('modified');

    const result = await setup.install('codex');

    expect(result.outcome).toBe('kept_modified');
    expect(await fs.readFile(skillFile, 'utf8')).toBe(edited);
  });

  it('源码运行不发布命令入口时如实报告入口还不存在', async () => {
    const home = await createHome();

    const view = await createAgentSkillSetup({ platform: 'darwin', homeDirectory: home }).read();

    expect(view.entry).toEqual({ path: path.join(home, '.linnya', 'bin', 'linnya'), available: false });
  });
});
