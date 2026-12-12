import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import type { HostFileLocator } from '@app/schemas';

function digest(value: string) {
  return createHash('sha256').update(value).digest('hex');
}
const records = z.record(z.hash('sha256'), z.hash('sha256'));

export type Approved = (locator: HostFileLocator, resolved?: string) => boolean;

// 同一 profile 内不同工作区、不同插件的授权互不继承。磁盘上无需再存一份原始路径。
export function createLocalFileGrants(profile: string, workspace: string) {
  const folder = path.join(profile, 'local-file-links', digest(workspace));
  const file = (pluginId: string) => path.join(folder, digest(pluginId) + '.json');
  // 不在每次可见行查询时解析整份文件，慢盘占满文件系统线程也不会拖住已加载授权的判定。
  const loaded = new Map<string, Record<string, string>>();
  let writes = Promise.resolve();
  function serialize(operation: () => Promise<void>) {
    const next = writes.then(operation);
    writes = next.catch(() => undefined);
    return next;
  }

  async function read(pluginId: string): Promise<Record<string, string>> {
    const existing = loaded.get(pluginId);
    if (existing) return existing;
    try {
      const entries = records.parse(JSON.parse(await readFile(file(pluginId), 'utf8')));
      loaded.set(pluginId, entries);
      return entries;
    } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return {};
      throw error;
    }
  }

  return {
    async snapshot(pluginId: string): Promise<Approved> {
      await writes;
      const entries = await read(pluginId);
      return (locator: HostFileLocator, resolved?: string) => {
        const expected = entries[digest(locator)];
        return expected !== undefined && (resolved === undefined || expected === digest(resolved));
      };
    },
    approve(pluginId: string, approvals: ReadonlyMap<HostFileLocator, string>, current: () => Promise<boolean>) {
      return serialize(async () => {
        const entries = { ...await read(pluginId) };
        for (const [locator, target] of approvals) entries[digest(locator)] = digest(target);
        await mkdir(folder, { recursive: true, mode: 0o700 });
        const temporary = file(pluginId) + '.' + randomUUID();
        try {
          await writeFile(temporary, JSON.stringify(entries), { mode: 0o600 });
          if (await current()) {
            await rename(temporary, file(pluginId));
            loaded.set(pluginId, entries);
          }
        } finally {
          await rm(temporary, { force: true });
        }
      });
    },
    forget(pluginId: string) {
      return serialize(async () => {
        loaded.delete(pluginId);
        await rm(file(pluginId), { force: true });
      });
    },
  };
}
