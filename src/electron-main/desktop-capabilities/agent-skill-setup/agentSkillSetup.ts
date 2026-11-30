import { access, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  AGENT_SKILL_TARGETS,
  agentSkillFileSegments,
  classifyAgentSkillCopy,
  findAgentSkillTarget,
  planAgentSkillInstall,
  type AgentSkillInstallResult,
  type AgentSkillSetupView,
  type AgentSkillTargetId,
} from '@app/schemas/agent-skill';
// 直接引用这个只依赖 node:path 的文件：经适配器的 index 引入会把控制桥的 HTTP 服务（express）打进主进程包。
import { resolveInstalledCliLauncherPath } from 'src/app-hosts/linnya/adapters/conversation-control-bridge/functions/createInstalledCliLauncher';

async function exists(target: string): Promise<boolean> {
  return access(target).then(() => true, () => false);
}

async function readTextIfPresent(filePath: string): Promise<string | null> {
  return readFile(filePath, 'utf8').catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
}

/**
 * 设置页“让你的 Agent 使用 Linnya”背后的读写：看各家 Agent 的技能目录里有没有 Linnya 技能，
 * 以及把技能装进去。能不能覆盖已有副本的规则在 `@app/schemas/agent-skill`，与命令行
 * `linnya agent-setup install` 相同；这里只装到用户主目录（全局），项目级安装由命令行做。
 */
export function createAgentSkillSetup(input: {
  readonly platform: NodeJS.Platform;
  readonly homeDirectory: string;
}) {
  const { platform, homeDirectory } = input;
  const skillFile = (id: AgentSkillTargetId): string => {
    const target = findAgentSkillTarget(id);
    if (!target) throw new Error(`Unknown agent skill target: ${id}`);
    return path.join(homeDirectory, ...agentSkillFileSegments(target, 'global'));
  };

  async function read(): Promise<AgentSkillSetupView> {
    const entryPath = resolveInstalledCliLauncherPath(platform, homeDirectory);
    return {
      entry: { path: entryPath, available: await exists(entryPath) },
      agents: await Promise.all(AGENT_SKILL_TARGETS.map(async target => {
        const filePath = skillFile(target.id);
        return {
          id: target.id,
          label: target.label,
          detected: await exists(path.join(homeDirectory, ...target.configRoot)),
          state: classifyAgentSkillCopy(await readTextIfPresent(filePath)),
          path: filePath,
        };
      })),
    };
  }

  async function install(id: AgentSkillTargetId): Promise<AgentSkillInstallResult> {
    const filePath = skillFile(id);
    const plan = planAgentSkillInstall(await readTextIfPresent(filePath));
    if (plan.content !== null) {
      await mkdir(path.dirname(filePath), { recursive: true });
      await writeFile(filePath, plan.content, 'utf8');
    }
    return { outcome: plan.outcome, view: await read() };
  }

  return { read, install };
}
