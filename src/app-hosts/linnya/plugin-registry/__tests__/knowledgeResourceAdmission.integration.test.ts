import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { expect, it } from 'vitest';
import knowledge from '../../../../../packages/plugins/knowledge/plugin.json';
import { installRuntimePathRoots } from 'src/shared/runtime-paths';
import { createSourceDistributionIdentity, installDistributionIdentity } from 'src/shared/distribution-identity';
import { assertKnowledgeResourceAdmission, isTrustedKnowledgeResourceSource } from '../knowledgeResourceAdmission';
import { describePluginData } from '../pluginDataRoot';
import { registeredBackendPluginDirectories } from '../registeredPluginDirectories';
import { clearPluginRuntimeStateForTests, setPluginRuntimeStateForTests } from '../pluginRuntimeState';

it('已授权旧资料可在无页面时接管与清理；同名外部来源、停用和两个受信资料申请均被拒绝', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'knowledge-resource-'));
  const official = path.join(root, 'packages/plugins');
  const { applicationSurfaceSlot, ...headless } = knowledge;
  function register(dir: string, manifest: typeof headless) {
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, 'plugin.json'), JSON.stringify(manifest));
    registeredBackendPluginDirectories.set(manifest.id, dir);
  }
  try {
    installRuntimePathRoots({ developmentRoot: root, appDataRoot: root, workspaceRoot: root, workspaceRootIsCustom: true });
    installDistributionIdentity(createSourceDistributionIdentity());
    setPluginRuntimeStateForTests({ installedPluginIds: [knowledge.id], enabledPluginIds: [knowledge.id] });
    const dir = path.join(official, knowledge.id);
    register(dir, knowledge);
    expect(applicationSurfaceSlot).toBe('knowledge-base');
    expect(() => assertKnowledgeResourceAdmission(knowledge.id)).not.toThrow();
    register(dir, headless);
    expect(() => assertKnowledgeResourceAdmission(knowledge.id)).not.toThrow();
    const descriptor = describePluginData({ pluginId: knowledge.id, registeredDirectory: dir, workspaceRoot: root, developmentRoot: root, forCleanup: true });
    expect(descriptor?.citationSourceNamespace).toBe('knowledge-base');
    expect(descriptor?.manifest.ownedTables).toHaveLength(8);
    setPluginRuntimeStateForTests({ installedPluginIds: [knowledge.id], enabledPluginIds: [] });
    expect(() => assertKnowledgeResourceAdmission(knowledge.id)).toThrow(/未启用/);
    expect(isTrustedKnowledgeResourceSource(knowledge.id)).toBe(true);
    register(path.join(root, 'external'), headless);
    expect(isTrustedKnowledgeResourceSource(knowledge.id)).toBe(false);
    register(dir, headless);
    const rival = { ...headless, id: 'rival' };
    register(path.join(official, rival.id), rival);
    expect(isTrustedKnowledgeResourceSource(knowledge.id)).toBe(false);
    expect(isTrustedKnowledgeResourceSource(rival.id)).toBe(false);
    registeredBackendPluginDirectories.delete(knowledge.id);
    expect(isTrustedKnowledgeResourceSource(rival.id)).toBe(false);
  } finally {
    registeredBackendPluginDirectories.clear();
    clearPluginRuntimeStateForTests();
    rmSync(root, { recursive: true, force: true });
  }
});
