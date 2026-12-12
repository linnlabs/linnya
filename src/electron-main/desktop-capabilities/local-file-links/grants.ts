import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import type { HostFileLocator, LocalFileAuthorization } from '@app/schemas';

function digest(value: string) {
  return createHash('sha256').update(value).digest('hex');
}
// 沿用旧文件中的真实路径摘要。null 表示只确认了地址，缺少键才是未授权。
const records = z.record(z.hash('sha256'), z.hash('sha256').nullable());
type Entries = z.infer<typeof records>;

export interface GrantSnapshot {
  state(locator: HostFileLocator): LocalFileAuthorization;
  matches(locator: HostFileLocator, realPath: string): boolean;
}

// 同一 profile 内不同工作区、不同插件的授权互不继承。磁盘上无需再存一份原始路径。
export function createLocalFileGrants(profile: string, workspace: string) {
  const folder = path.join(profile, 'local-file-links', digest(workspace));
  const file = (pluginId: string) => path.join(folder, digest(pluginId) + '.json');
  // 工作区启动时加载本机记录。整列授权统计只查内存，首次查询也不触盘。
  const loaded = new Map<string, Entries | Error>();
  async function restore() {
    const files = await readdir(folder, { withFileTypes: true }).catch((error: unknown) => {
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return [];
      throw error;
    });
    for (const entry of files) {
      if (!entry.isFile() || !/^[a-f0-9]{64}\.json$/u.test(entry.name)) continue;
      const name = path.join(folder, entry.name);
      try {
        loaded.set(name, records.parse(JSON.parse(await readFile(name, 'utf8'))));
      } catch (error) {
        // 单个插件记录损坏不应使其他插件失效，也不能把损坏的记录当空表覆盖。
        if (!(error instanceof Error)) throw error;
        loaded.set(name, error);
      }
    }
  }
  const restored = restore().then(() => null, (error: unknown) => ({ error }));
  let writes = Promise.resolve();
  function serialize(operation: () => Promise<void>) {
    const next = writes.then(operation);
    writes = next.catch(() => undefined);
    return next;
  }

  async function read(pluginId: string): Promise<Entries> {
    const failure = await restored;
    if (failure) throw failure.error;
    const entries = loaded.get(file(pluginId));
    if (entries instanceof Error) throw entries;
    return entries ?? {};
  }

  function update(pluginId: string, change: (entries: Entries) => void, current: () => Promise<boolean>) {
    return serialize(async () => {
      const entries = { ...await read(pluginId) };
      change(entries);
      await mkdir(folder, { recursive: true, mode: 0o700 });
      const temporary = file(pluginId) + '.' + randomUUID();
      try {
        await writeFile(temporary, JSON.stringify(entries), { mode: 0o600 });
        if (await current()) {
          await rename(temporary, file(pluginId));
          loaded.set(file(pluginId), entries);
        }
      } finally {
        await rm(temporary, { force: true });
      }
    });
  }

  return {
    async snapshot(pluginId: string): Promise<GrantSnapshot> {
      await writes;
      const entries = await read(pluginId);
      return {
        state(locator) {
          const target = entries[digest(locator)];
          if (target === undefined) return 'unauthorized';
          return target === null ? 'unbound' : 'bound';
        },
        matches: (locator, realPath) => entries[digest(locator)] === digest(realPath),
      };
    },
    approve(pluginId: string, approvals: ReadonlyMap<HostFileLocator, string | null>, current: () => Promise<boolean>) {
      return update(pluginId, entries => {
        for (const [locator, target] of approvals) {
          const key = digest(locator);
          // 确认框等待期间，用户可能已通过选择器绑定了目标。
          if (target !== null) entries[key] = digest(target);
          else if (entries[key] === undefined) entries[key] = null;
        }
      }, current);
    },
    resolvePending(pluginId: string, results: ReadonlyMap<HostFileLocator, string | undefined>, current: () => Promise<boolean>) {
      return update(pluginId, entries => {
        for (const [locator, target] of results) {
          const key = digest(locator);
          if (entries[key] !== null) continue;
          // 改指的地址须能再次进入确认框，不能被当作已授权跳过。
          if (target === undefined) delete entries[key];
          else entries[key] = digest(target);
        }
      }, current);
    },
    forget(pluginId: string) {
      return serialize(async () => {
        await restored;
        loaded.delete(file(pluginId));
        await rm(file(pluginId), { force: true });
      });
    },
  };
}
