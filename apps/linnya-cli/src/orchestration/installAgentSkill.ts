import { mkdir, readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  agentSkillFileSegments,
  planAgentSkillInstall,
  type AgentSkillInstallOutcome,
  type AgentSkillScope,
  type AgentSkillTarget,
} from '@app/schemas/agent-skill';

export interface AgentSkillInstallReceipt {
  readonly agent: string;
  readonly scope: AgentSkillScope;
  readonly outcome: AgentSkillInstallOutcome;
  readonly path: string;
}

/**
 * 把 Linnya 技能装进一个 Agent 的技能目录。global 装到用户主目录，project 装到当前目录。
 * 规则在 `@app/schemas/agent-skill`：只新建，或更新 Linnya 自己装的、没被改过的副本。
 */
export async function installAgentSkill(target: AgentSkillTarget, scope: AgentSkillScope): Promise<AgentSkillInstallReceipt> {
  const base = scope === 'global' ? os.homedir() : process.cwd();
  const filePath = path.join(base, ...agentSkillFileSegments(target, scope));
  const existing = await readFile(filePath, 'utf8').catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  const plan = planAgentSkillInstall(existing);
  if (plan.content !== null) {
    await mkdir(path.dirname(filePath), { recursive: true });
    await writeFile(filePath, plan.content, 'utf8');
  }
  return { agent: target.id, scope, outcome: plan.outcome, path: filePath };
}
