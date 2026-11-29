import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { runCliProcess } from './__test-helpers__/scriptedCliBridge';

const repoRoot = path.resolve(import.meta.dirname, '../../../..');
const temporaryHomes: string[] = [];

afterEach(async () => {
  await Promise.all(temporaryHomes.splice(0).map(home => fs.rm(home, { recursive: true, force: true })));
});

/** 每条用例一个空的主目录：技能只能装进这里，不会碰到运行测试的人自己的 Agent 配置。 */
async function createHome(): Promise<{
  readonly home: string;
  readonly environment: Readonly<Record<string, string>>;
  /** 指向不存在的连接文件：agent-setup 不需要 App 在运行。 */
  readonly connectionFile: string;
}> {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'linnya-agent-setup-'));
  temporaryHomes.push(home);
  return {
    home,
    environment: { HOME: home, USERPROFILE: home },
    connectionFile: path.join(home, 'no-app-running.json'),
  };
}

/** 与技能文件末尾标记相同的 FNV-1a 摘要，用来造一份“旧版 Linnya 装的、没人改过”的副本。 */
function markerDigest(text: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

function installedByLinnya(body: string): string {
  return `${body}\n<!-- linnya-skill ${markerDigest(body)}: Linnya keeps this file up to date until you change it. -->\n`;
}

async function install(agent: string, context: Awaited<ReturnType<typeof createHome>>) {
  const result = await runCliProcess(['agent-setup', 'install', '--agent', agent], context.connectionFile, context.environment);
  expect(result.stderr).toBe('');
  expect(result.exitCode).toBe(0);
  const receipt: unknown = JSON.parse(result.stdout);
  return receipt;
}

// 每条都启动真实 CLI 子进程并加载 tsx，ci:local 并发负载下会超过默认 5 秒。
describe('linnya agent-setup real process', { timeout: 60_000 }, () => {
  it('App 没开也能取到技能正文，装进各家目录的就是这份正文', async () => {
    const context = await createHome();

    const printed = await runCliProcess(['agent-setup', 'skill'], context.connectionFile, context.environment);
    expect(printed.exitCode).toBe(0);
    expect(printed.stderr).toBe('');
    expect(printed.stdout).toMatch(/^---\nname: linnya\ndescription: /u);
    expect(printed.stdout).toContain('~/.linnya/bin/linnya');
    // 仓库里给“从 Git 仓库装技能”的工具用的那一份，必须与命令输出一字不差。
    expect(await fs.readFile(path.join(repoRoot, 'skills', 'linnya', 'SKILL.md'), 'utf8')).toBe(printed.stdout);

    const skillFiles = {
      'claude-code': path.join(context.home, '.claude', 'skills', 'linnya', 'SKILL.md'),
      codex: path.join(context.home, '.codex', 'skills', 'linnya', 'SKILL.md'),
      antigravity: path.join(context.home, '.gemini', 'config', 'skills', 'linnya', 'SKILL.md'),
    };
    for (const [agent, skillFile] of Object.entries(skillFiles)) {
      expect(await install(agent, context)).toEqual({
        schema_version: 1,
        ok: true,
        command: 'agent-setup',
        agent,
        scope: 'global',
        outcome: 'installed',
        path: skillFile,
      });
      expect(await fs.readFile(skillFile, 'utf8')).toBe(printed.stdout);
    }
  });

  it('重复安装不重写；用户改过的副本原样保留；旧版 Linnya 装的副本会更新', async () => {
    const context = await createHome();
    const skillFile = path.join(context.home, '.codex', 'skills', 'linnya', 'SKILL.md');

    expect(await install('codex', context)).toMatchObject({ outcome: 'installed' });
    const current = await fs.readFile(skillFile, 'utf8');
    expect(await install('codex', context)).toMatchObject({ outcome: 'up_to_date' });

    // 用户在装好的技能里加了自己的一条规则。
    const edited = current.replace('## Rules', '## Rules\n\n- Always write decks in English.');
    await fs.writeFile(skillFile, edited, 'utf8');
    expect(await install('codex', context)).toMatchObject({ outcome: 'kept_modified', path: skillFile });
    expect(await fs.readFile(skillFile, 'utf8')).toBe(edited);

    // 用户自己写的同名技能，从来不是 Linnya 装的。
    await fs.writeFile(skillFile, '# my own linnya notes\n', 'utf8');
    expect(await install('codex', context)).toMatchObject({ outcome: 'kept_modified' });
    expect(await fs.readFile(skillFile, 'utf8')).toBe('# my own linnya notes\n');

    // 旧版 Linnya 写的正文，标记完好；Windows 上换行被改成 CRLF 也不算用户改动。
    const older = installedByLinnya('---\nname: linnya\ndescription: older text\n---\n\n# Linnya\n');
    await fs.writeFile(skillFile, older.replace(/\n/gu, '\r\n'), 'utf8');
    expect(await install('codex', context)).toMatchObject({ outcome: 'updated' });
    expect(await fs.readFile(skillFile, 'utf8')).toBe(current);
  });

  it('没核对过技能目录的 Agent 不猜目录，指给它自己保存技能正文的办法', async () => {
    const context = await createHome();

    const result = await runCliProcess(['agent-setup', 'install', '--agent', 'opencode'], context.connectionFile, context.environment);

    expect(result.exitCode).toBe(2);
    expect(result.stdout).toBe('');
    expect(JSON.parse(result.stderr)).toMatchObject({
      error: {
        code: 'invalid_request',
        message: expect.stringMatching(/claude-code, codex, antigravity.*agent-setup skill/u),
      },
    });
    expect(await fs.readdir(context.home)).toEqual([]);
  });
});
