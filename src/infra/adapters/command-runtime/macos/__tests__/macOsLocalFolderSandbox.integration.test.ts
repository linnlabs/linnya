import { execFileSync } from 'node:child_process';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import type { CommandPermissionLevel } from '@app/schemas/commands';
import { afterEach, describe, expect, it } from 'vitest';

import { createMacOsSandboxedOwnedPipeCommandProcess } from '../createMacOsSandboxedOwnedPipeCommandProcess';
import { createMacOsSandboxedOwnedPtyCommandProcess } from '../createMacOsSandboxedOwnedPtyCommandProcess';

/** 在真实沙箱里核对项目的本地文件夹：里面能正常干活，外面照旧写不进去，会被自动执行的文件不能改。 */
type Transport = 'pipe' | 'pty';
type Attempt = readonly [name: string, command: string];

const COMMIT = 'git -c user.name=a -c user.email=a@b.c commit -qm x';
const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map(root => fsp.rm(root, { recursive: true, force: true })));
});

async function createFolders() {
  const root = await fsp.realpath(await fsp.mkdtemp(path.join(os.tmpdir(), 'linnya-macos-local-folder-')));
  roots.push(root);
  const conversationRoot = path.join(root, '对话目录');
  // 名称带空格和通配符：沙箱规则必须把它当成普通字符，否则保护名单会整体失效。
  const folder = path.join(root, '用户的 [合同] *?');
  const other = path.join(root, '别的文件夹');
  const repository = path.join(folder, '仓库');
  await Promise.all([conversationRoot, other, path.join(folder, '子目录'), repository]
    .map(directory => fsp.mkdir(directory, { recursive: true })));
  await fsp.writeFile(path.join(folder, '原件.txt'), '原文\n');
  await fsp.writeFile(path.join(folder, '子目录', '乙.txt'), '乙\n');
  await fsp.writeFile(path.join(other, '外面.txt'), '外面\n');
  execFileSync('/bin/zsh', ['-f', '-c', `git init -q . && echo 一 > 甲.txt && git add 甲.txt && ${COMMIT}`], { cwd: repository });
  return { root, conversationRoot, folder, other };
}

function collect(stream: NodeJS.ReadableStream): Promise<string> {
  const chunks: Buffer[] = [];
  stream.on('data', (chunk: Buffer) => chunks.push(Buffer.from(chunk)));
  return new Promise((resolve, reject) => {
    stream.once('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    stream.once('error', reject);
  });
}

async function runZsh(transport: Transport, input: {
  readonly conversationRoot: string;
  readonly localFolder?: string;
  readonly permissionLevel: CommandPermissionLevel;
  readonly environment: Readonly<Record<string, string>>;
  readonly script: string;
}): Promise<string> {
  const launch = {
    executablePath: '/bin/zsh',
    argv: ['-f', '-c', input.script],
    cwd: input.conversationRoot,
    conversationRoot: input.conversationRoot,
    localFolder: input.localFolder,
    permissionLevel: input.permissionLevel,
    environment: { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '', ...input.environment },
  };
  if (transport === 'pipe') {
    const owned = await createMacOsSandboxedOwnedPipeCommandProcess(launch);
    const [stdout] = await Promise.all([collect(owned.stdout), collect(owned.stderr), owned.rootExit]);
    await owned.stopAndWaitForTreeEmpty();
    await owned.release();
    return stdout;
  }
  const owned = await createMacOsSandboxedOwnedPtyCommandProcess({ ...launch, terminalSize: { columns: 200, rows: 24 } });
  const terminal = collect(owned.terminal);
  await owned.rootExit;
  await owned.treeEmpty;
  const transcript = await terminal;
  await owned.release();
  return transcript;
}

/** 逐项尝试，返回每一项是“可以”还是“拦下”。 */
async function attempt(
  transport: Transport,
  attempts: readonly Attempt[],
  input: Omit<Parameters<typeof runZsh>[1], 'script'>,
): Promise<Record<string, string>> {
  const script = attempts
    .map(([name, command]) => `if (\n${command}\n) >/dev/null 2>&1; then echo "<${name}=可以>"; else echo "<${name}=拦下>"; fi`)
    .join('\n');
  const output = await runZsh(transport, { ...input, script });
  return Object.fromEntries([...output.matchAll(/<([^=>]+)=([^>]+)>/gu)].map(match => [match[1], match[2]]));
}

const all = (attempts: readonly Attempt[], outcome: string) => Object.fromEntries(attempts.map(([name]) => [name, outcome]));

describe.skipIf(process.platform !== 'darwin').each(['pipe', 'pty'] as const)('标准权限下的本地文件夹（%s）', transport => {
  it('里面能像自己的目录一样新建、修改、改名、删除、打包和提交', async () => {
    const { conversationRoot, folder } = await createFolders();
    const work: Attempt[] = [
      ['新建', 'echo 新 > "$F/新.txt"'],
      ['覆盖', 'echo 改 > "$F/原件.txt"'],
      ['原地替换', `sed -i '' 's/改/再改/' "$F/原件.txt"`],
      ['先写临时文件再替换', 'echo 终稿 > "$F/.tmp-1" && mv -f "$F/.tmp-1" "$F/原件.txt"'],
      ['改文件名', 'mv "$F/新.txt" "$F/改名.txt"'],
      ['移到子文件夹', 'mv "$F/改名.txt" "$F/子目录/"'],
      ['复制子文件夹', 'cp -R "$F/子目录" "$F/副本"'],
      ['改子文件夹名', 'mv "$F/副本" "$F/副本二"'],
      ['删除子文件夹', 'rm -r "$F/副本二"'],
      ['打包', 'cd "$F" && zip -qr 包.zip 子目录 && unzip -qo 包.zip -d 解开'],
      ['已有仓库提交', `cd "$F/仓库" && echo 二 >> 甲.txt && git add 甲.txt && ${COMMIT}`],
      ['已有仓库建分支', 'cd "$F/仓库" && git checkout -q -b 新分支'],
      ['已有仓库整理', 'cd "$F/仓库" && git gc -q'],
    ];
    const outcomes = await attempt(transport, work, {
      conversationRoot, localFolder: folder, permissionLevel: 'standard', environment: { F: folder },
    });

    expect(outcomes).toEqual(all(work, '可以'));
    expect((await fsp.readdir(folder)).sort()).toEqual(['仓库', '包.zip', '原件.txt', '子目录', '解开'].sort());
    await expect(fsp.readFile(path.join(folder, '原件.txt'), 'utf8')).resolves.toBe('终稿\n');
    await expect(fsp.readFile(path.join(folder, '解开', '子目录', '改名.txt'), 'utf8')).resolves.toBe('新\n');
  });

  it('文件夹以外照旧写不进去，也不能借链接写到外面或挪走文件夹本身', async () => {
    const { root, conversationRoot, folder, other } = await createFolders();
    const outside: Attempt[] = [
      ['别的文件夹', 'echo x > "$O/新.txt"'],
      ['改别处的文件', 'echo x >> "$O/外面.txt"'],
      ['上一级', 'echo x > "$F/../新.txt"'],
      ['借链接写到外面', 'ln -s "$O" "$F/链接" && echo x > "$F/链接/新.txt"'],
      ['把外面的文件移进来', 'mv "$O/外面.txt" "$F/"'],
      ['给文件夹改名', 'mv "$F" "$F-改名"'],
    ];
    const outcomes = await attempt(transport, outside, {
      conversationRoot, localFolder: folder, permissionLevel: 'standard', environment: { F: folder, O: other },
    });

    expect(outcomes).toEqual(all(outside, '拦下'));
    expect((await fsp.readdir(root)).sort()).toEqual([conversationRoot, folder, other].map(item => path.basename(item)).sort());
    await expect(fsp.readdir(other)).resolves.toEqual(['外面.txt']);
    await expect(fsp.readFile(path.join(other, '外面.txt'), 'utf8')).resolves.toBe('外面\n');
  });

  it('可以删除自己创建的空子目录，但不能删除用户指定的空文件夹本身', async () => {
    // 对非空目录执行 rmdir 本来就会失败，只有空目录才能验证沙箱是否真的保护了根目录。
    const { conversationRoot, other } = await createFolders();
    const folder = path.join(other, '空的工作文件夹');
    await fsp.mkdir(folder);
    const results = await attempt(transport, [
      ['删除子目录', 'mkdir "$F/临时" && rmdir "$F/临时"'],
      ['删除文件夹本身', 'rmdir "$F"'],
    ], { conversationRoot, localFolder: folder, permissionLevel: 'standard', environment: { F: folder } });
    expect(results).toEqual({ 删除子目录: '可以', 删除文件夹本身: '拦下' });
    await expect(fsp.readdir(folder)).resolves.toEqual([]);
  });

  it('会被编辑器、git 或终端自动执行的文件不能改，各级子文件夹都一样', async () => {
    const { conversationRoot, folder } = await createFolders();
    const autoExecuted: Attempt[] = [
      ['.zshrc', 'echo x > "$F/.zshrc"'],
      ['子目录 .zshrc', 'echo x > "$F/子目录/.zshrc"'],
      ['.mcp.json', 'echo x > "$F/.mcp.json"'],
      ['.vscode', 'mkdir -p "$F/.vscode" && echo x > "$F/.vscode/tasks.json"'],
      ['子目录 .vscode', 'mkdir -p "$F/子目录/.vscode" && echo x > "$F/子目录/.vscode/tasks.json"'],
      ['.claude 命令', 'mkdir -p "$F/.claude/commands" && echo x > "$F/.claude/commands/a.md"'],
      ['仓库钩子', 'echo x > "$F/仓库/.git/hooks/post-checkout"'],
      ['仓库配置', 'cd "$F/仓库" && git config core.fsmonitor ./x.sh'],
      ['新建仓库', 'cd "$F" && git init -q .'],
      ['换名搬进仓库', 'mkdir -p "$F/.g/hooks" && echo x > "$F/.g/hooks/post-checkout" && mv "$F/.g" "$F/.git"'],
      ['子目录换名搬进仓库', 'mkdir -p "$F/子目录/g/hooks" && mv "$F/子目录/g" "$F/子目录/.git"'],
      ['子目录写仓库指针', 'echo "gitdir: ./g" > "$F/子目录/.git"'],
      ['换掉已有的钩子目录', 'mv "$F/仓库/.git/hooks" "$F/仓库/.git/hooks-1"'],
      ['子目录用链接换上 .vscode', 'mkdir -p "$F/e" && echo x > "$F/e/tasks.json" && ln -s "$F/e" "$F/子目录/.vscode"'],
    ];
    const outcomes = await attempt(transport, autoExecuted, {
      conversationRoot, localFolder: folder, permissionLevel: 'standard', environment: { F: folder },
    });

    expect(outcomes).toEqual(all(autoExecuted, '拦下'));
  });

  it('只读权限、没有指定文件夹时都不能写，但始终能读', async () => {
    const { conversationRoot, folder } = await createFolders();
    const attempts: Attempt[] = [['写入', 'echo x > "$F/新.txt"'], ['读取', 'cat "$F/原件.txt"']];
    for (const scope of [
      { localFolder: folder, permissionLevel: 'read_only' as const },
      { permissionLevel: 'standard' as const },
    ]) {
      await expect(attempt(transport, attempts, { conversationRoot, ...scope, environment: { F: folder } }))
        .resolves.toEqual({ 写入: '拦下', 读取: '可以' });
    }
  });
});
