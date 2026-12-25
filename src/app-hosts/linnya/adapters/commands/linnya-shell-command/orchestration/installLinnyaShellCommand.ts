import { randomUUID } from 'node:crypto';
import { promises as fsp } from 'node:fs';
import path from 'node:path';

async function ensureRealDirectory(directory: string): Promise<void> {
  await fsp.mkdir(directory, { recursive: true, mode: 0o700 });
  const stat = await fsp.lstat(directory);
  if (!stat.isDirectory() || stat.isSymbolicLink()) {
    throw new Error('Command directory must be a real directory.');
  }
}

async function copyExecutableAtomically(source: string, destination: string): Promise<void> {
  const temporaryPath = `${destination}.pending-${process.pid}-${randomUUID()}`;
  try {
    await fsp.copyFile(source, temporaryPath);
    if (process.platform !== 'win32') await fsp.chmod(temporaryPath, 0o700);
    if (process.platform === 'win32') await fsp.rm(destination, { force: true });
    await fsp.rename(temporaryPath, destination);
  } catch (error: unknown) {
    await fsp.rm(temporaryPath, { force: true });
    throw error;
  }
}

/** 0.3 及更早版本给每个插件各装一个 `linnya-<插件>`，旧文件留在 PATH 里只会报连接失败。 */
async function removePluginCommands(directory: string): Promise<void> {
  const entries = await fsp.readdir(directory, { withFileTypes: true });
  await Promise.all(entries
    .filter(entry => entry.isFile() && (entry.name === 'launchers.json' || entry.name.startsWith('linnya-')))
    .map(entry => fsp.rm(path.join(directory, entry.name), { force: true })));
}

/**
 * 把 `linnya` 命令装进对话 Shell 的受管目录。它是通用 Rust client 的副本，只把整行参数转交给当前 App，
 * 文件里没有 endpoint、token 或数据路径；装了哪些插件由 App 判断，启停插件不用重装。
 */
export async function installLinnyaShellCommand(input: {
  readonly directory: string;
  readonly clientExecutablePath: string;
}): Promise<void> {
  if (!path.isAbsolute(input.directory) || !path.isAbsolute(input.clientExecutablePath)) {
    throw new Error('Command directory and client path must be absolute.');
  }
  if (!(await fsp.stat(input.clientExecutablePath)).isFile()) {
    throw new Error('Command client must be a regular file.');
  }
  await ensureRealDirectory(input.directory);
  await copyExecutableAtomically(
    input.clientExecutablePath,
    path.join(input.directory, process.platform === 'win32' ? 'linnya.exe' : 'linnya'),
  );
  await removePluginCommands(input.directory);
}
