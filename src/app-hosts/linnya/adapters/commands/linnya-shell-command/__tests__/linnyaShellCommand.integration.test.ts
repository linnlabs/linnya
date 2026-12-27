import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { installLinnyaShellCommand, prependCommandDirectory } from '..';

const roots: string[] = [];
const command = process.platform === 'win32' ? 'linnya.exe' : 'linnya';

afterEach(async () => {
  await Promise.all(roots.splice(0).map(root => fsp.rm(root, { recursive: true, force: true })));
});

async function createRoot(): Promise<{ directory: string; clientExecutablePath: string }> {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'linnya-shell-command-'));
  roots.push(root);
  const clientExecutablePath = path.join(root, 'linnya-plugin-cli-client');
  await fsp.writeFile(clientExecutablePath, 'client');
  return { directory: path.join(root, 'CommandRuntimes', 'v2', 'bin'), clientExecutablePath };
}

describe('对话 Shell 的 linnya 命令', () => {
  it('只装一个 linnya，App 更新后换成新的 client', async () => {
    const paths = await createRoot();
    await installLinnyaShellCommand(paths);
    expect(await fsp.readdir(paths.directory)).toEqual([command]);

    await fsp.writeFile(paths.clientExecutablePath, 'client 2');
    await installLinnyaShellCommand(paths);
    expect(await fsp.readdir(paths.directory)).toEqual([command]);
    expect(await fsp.readFile(path.join(paths.directory, command), 'utf8')).toBe('client 2');
  });

  it('清掉旧版本给每个插件各装的命令，不动用户自己放进去的文件', async () => {
    const paths = await createRoot();
    await fsp.mkdir(paths.directory, { recursive: true });
    for (const name of ['linnya-slides', 'linnya-base.exe', 'launchers.json', 'user-command']) {
      await fsp.writeFile(path.join(paths.directory, name), name);
    }
    await installLinnyaShellCommand(paths);
    expect((await fsp.readdir(paths.directory)).sort()).toEqual([command, 'user-command']);
  });

  it('在用户 PATH 前只加入受管目录，并保留原始 key 大小写', () => {
    const directory = path.resolve('/tmp/linnya cli/bin');
    expect(prependCommandDirectory({ Path: '/usr/bin:/bin' }, directory)).toEqual({
      Path: `${directory}${path.delimiter}/usr/bin:/bin`,
    });
  });
});
