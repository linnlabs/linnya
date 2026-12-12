import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createLocalFileLinksAdmission } from './localFileLinksAdmission';

const pluginDir = path.resolve('fixtures/example');
const trust = {
  packaged: false,
  backendDirectDirs: [pluginDir],
  workspaceRoot: process.cwd(),
  bundledPluginRoot: undefined,
  getRegisteredPluginDirectory: () => pluginDir,
};
const entry = {
  pluginId: 'example', pluginDir, version: '1.0.0', rendererUiRange: '^3.0.0',
  entryUrl: 'plugin://example/renderer.js', cssUrls: [], requestsLocalFileLinks: true,
};
const display = { name: '示例插件', localizedNames: { 'en-US': 'Example Plugin' } };

describe('本地文件能力的 Host 装配', () => {
  it('没有显式声明、跨目录、生产环境自报 direct、版本不匹配和未启用均无资格', () => {
    let enabled = true;
    const admission = createLocalFileLinksAdmission({
      meta: () => ({ version: entry.version, ...display }), directory: () => pluginDir, enabled: () => enabled,
    });
    const denied = [
      admission.attach([{ ...entry, requestsLocalFileLinks: false }], trust),
      admission.attach([{ ...entry, pluginDir: path.resolve('other') }], trust),
      admission.attach([{ ...entry, sourceKind: 'direct' }], { ...trust, packaged: true }),
      admission.attach([{ ...entry, version: '2.0.0' }], trust),
    ];
    enabled = false;
    denied.push(admission.attach([entry], trust));
    for (const result of denied) expect(result[0]).not.toHaveProperty('localFileLinksAdmission');
    expect(admission.resolve(entry.pluginId)).toBeNull();
  });

  it('快照不变时沿用资格，停用、版本替换、撤销声明后旧资格不复活', () => {
    let version = entry.version;
    const admission = createLocalFileLinksAdmission({
      meta: () => ({ version, ...display }), directory: () => pluginDir, enabled: () => true,
    });
    function issue() {
      const [result] = admission.attach([entry], trust);
      if (!('localFileLinksAdmission' in result)) throw new Error('未装配测试入口');
      return result.localFileLinksAdmission;
    }
    const original = issue();
    expect(issue()).toEqual(original);
    expect(admission.resolve(original)).toEqual({ id: entry.pluginId, ...display });
    admission.revoke(entry.pluginId);
    const next = issue();
    expect(admission.resolve(original)).toBeNull();
    version = '2.0.0';
    expect(admission.resolve(next)).toBeNull();
    version = entry.version;
    const updated = issue();
    admission.attach([{ ...entry, requestsLocalFileLinks: false }], trust);
    expect(admission.resolve(updated)).toBeNull();
  });
});
