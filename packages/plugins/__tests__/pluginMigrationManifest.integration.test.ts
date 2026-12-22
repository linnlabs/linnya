import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parsePluginManifest } from '@app/schemas';
import type { PluginBackendContribution } from '@plugin/backend/pluginContribution';

type DataContribution = Pick<PluginBackendContribution, 'ownedTables' | 'pluginMigrations'>;

const backends: Record<string, () => Promise<DataContribution>> = {
  base: async () => (await import('../base/src/backend')).backendPlugin,
  canvas: async () => (await import('../canvas/src/backend')).backendPlugin,
  decision: async () => (await import('../decision/src/backend')).backendPlugin,
  knowledge: async () => (await import('../knowledge/src/backend')).default,
  slides: async () => (await import('../slides/src/backend')).backendPlugin,
};

// 发布校验按清单里的条数核对安装后的迁移账本。后端加了迁移而清单漏写，平时一切正常，到打包发布才失败。
describe.each(Object.entries(backends))('%s 插件的数据清单', (pluginId, loadBackend) => {
  it('plugin.json 写明后端真正执行的每一条迁移和归属表', async () => {
    const manifest = parsePluginManifest(JSON.parse(
      fs.readFileSync(path.resolve(import.meta.dirname, '..', pluginId, 'plugin.json'), 'utf8'),
    ));
    const backend = await loadBackend();
    expect(manifest.migrations).toEqual(
      (backend.pluginMigrations ?? []).map(({ version, description }) => ({ version, description })),
    );
    expect(manifest.ownedTables).toEqual(backend.ownedTables);
    // 要整个加载插件后端，和别的用例一起跑时光加载就可能超过默认的 5 秒。
  }, 60_000);
});
