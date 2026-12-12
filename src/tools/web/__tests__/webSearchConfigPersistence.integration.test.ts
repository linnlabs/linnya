import { createFileCredentialStorage } from '../../../infra/adapters/credential-storage/file/createFileCredentialStorage';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FileWebSearchConfigStore } from '../../../infra/adapters/web-search-config/fileWebSearchConfigStore';
import { toWebSearchConfigView } from '../websearch/functions/normalizeWebSearchConfig';
import { installWebSearchConfigReader } from '../websearch/ports/webSearchConfigReader';
import { createWebSearchProvider } from '../websearch/providers/factory';

function credentialPath(configPath: string): string {
  return path.join(path.dirname(configPath), 'credentials.json');
}
function storage(configPath: string) {
  return createFileCredentialStorage(credentialPath(configPath));
}


describe('Web Search 配置保存与重启恢复', () => {
  let tempRoot: string;
  let configPath: string;

  beforeEach(() => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'linnya-web-search-config-'));
    configPath = path.join(tempRoot, 'config', 'web_search.json');
  });

  afterEach(() => {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  });

  it('BYOK Key 保存在统一凭据文件，重启恢复后 get 视图仍只返回掩码状态', async () => {
    const store = await FileWebSearchConfigStore.open(configPath, storage(configPath));
    await store.save({ engine: 'serper', keySource: 'byok', byokKey: 'private-serper-key' });
    expect(fs.readFileSync(credentialPath(configPath), 'utf8')).toContain('private-serper-key');

    const restarted = await FileWebSearchConfigStore.open(configPath, storage(configPath));
    expect(restarted.read()).toMatchObject({
      engine: 'serper',
      keySource: 'byok',
      byokKey: 'private-serper-key',
    });
    expect(toWebSearchConfigView(restarted.readSettings())).toEqual({
      engine: 'serper',
      engines: {
        parallel_free: { keySource: 'none', hasByokKey: false },
        serper: { keySource: 'byok', hasByokKey: true },
      },
    });

    await restarted.save({ engine: 'serper', keySource: 'byok' });
    expect(restarted.read().byokKey).toBe('private-serper-key');
  });

  it('多个引擎分别保存凭证，重启和来回切换都不会互相覆盖', async () => {
    const store = await FileWebSearchConfigStore.open(configPath, storage(configPath));
    await store.save({ engine: 'serper', keySource: 'byok', byokKey: 'serper-key' });
    await store.save({ engine: 'tavily', keySource: 'byok', byokKey: 'tavily-key' });

    const restarted = await FileWebSearchConfigStore.open(configPath, storage(configPath));
    expect(restarted.read()).toMatchObject({ engine: 'tavily', byokKey: 'tavily-key' });
    await restarted.save({ engine: 'serper', keySource: 'byok' });
    expect(restarted.read()).toMatchObject({ engine: 'serper', byokKey: 'serper-key' });
    expect(fs.readFileSync(credentialPath(configPath), 'utf8')).toContain('serper-key');
    expect(fs.readFileSync(credentialPath(configPath), 'utf8')).toContain('tavily-key');
  });

  it('从 v3 偏好恢复自托管地址，后续保存也不带入其他引擎的旧 Key', async () => {
    fs.mkdirSync(path.dirname(configPath), { recursive: true });
    fs.writeFileSync(configPath, JSON.stringify({
      version: 3,
      settings: {
        engine: 'searxng',
        slots: {
          searxng: { keySource: 'none', searxngBaseUrl: 'https://search.example.com' },
          serper: { keySource: 'byok', byokKey: 'obsolete-key' },
        },
      },
    }));
    const store = await FileWebSearchConfigStore.open(configPath, storage(configPath));
    expect(store.read()).toEqual({
      engine: 'searxng', keySource: 'none', searxngBaseUrl: 'https://search.example.com/',
    });
    await store.save({ engine: 'serper', keySource: 'byok' });
    expect(store.read()).not.toHaveProperty('byokKey');
    expect(fs.readFileSync(credentialPath(configPath), 'utf8')).not.toContain('obsolete-key');
  });

  it('旧版本配置明确失败，不保留 Cloud 搜索兼容读取', async () => {
    fs.mkdirSync(path.dirname(configPath), { recursive: true });
    fs.writeFileSync(configPath, JSON.stringify({
      version: 2,
      settings: {
        engine: 'serper',
        slots: { serper: { keySource: 'cloud' } },
      },
    }));

    await expect(FileWebSearchConfigStore.open(configPath, storage(configPath))).rejects.toThrow('保留原文件');
  });

  it('保存 BYOK 后，重启实例通过配置 port 创建唯一搜索服务', async () => {
    const store = await FileWebSearchConfigStore.open(configPath, storage(configPath));
    await store.save({
      engine: 'serper',
      keySource: 'byok',
      byokKey: 'saved-serper-key',
    });
    const restarted = await FileWebSearchConfigStore.open(configPath, storage(configPath));
    const uninstall = installWebSearchConfigReader(restarted);
    try {
      expect(createWebSearchProvider(undefined, { environment: {} }).name).toBe('serper');
    } finally {
      uninstall();
    }
  });
});
