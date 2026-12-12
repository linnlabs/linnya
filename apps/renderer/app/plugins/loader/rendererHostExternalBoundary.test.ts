// @vitest-environment jsdom
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  beginProjectFileNavigation,
  trackInitialDocumentRegistration,
} from '@/app/layout/orchestration/projectFileNavigationIntent';
import { hostRendererExternalUrls } from '../../../../../packages/plugins/rendererHostExternalMap.mjs';
import {
  rendererUiPluginRuntimeEntries,
  rendererUiRuntimeEntries,
} from '../../../../../scripts/build/renderer-ui-runtime/rendererUiRuntimeEntryCatalog.mjs';
import {
  RENDERER_MODULE_RESOLUTION_CATALOG,
} from '../../../../../scripts/build/renderer-module-resolution/definitions/rendererModuleResolutionCatalog.js';

const protocolHandlers = vi.hoisted(
  () => new Map<string, (request: Request) => Response | Promise<Response>>()
);
vi.mock('electron', () => ({
  net: { fetch },
  protocol: {
    handle: (scheme: string, handler: (request: Request) => Response | Promise<Response>) =>
      protocolHandlers.set(scheme, handler),
  },
}));
import { registerPluginProtocolHandler } from '../../../../../src/electron-main/plugins/loader/pluginProtocol';

const root = process.cwd();
const workspacePluginRoot = 'packages/plugins';

const workspaceRendererPlugins = fs
  .readdirSync(path.join(root, workspacePluginRoot), { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => path.posix.join(workspacePluginRoot, entry.name))
  .filter((packageDir) => fs.existsSync(path.join(root, packageDir, 'plugin.json')))
  .filter((packageDir) => fs.existsSync(path.join(root, packageDir, 'src/renderer')))
  .sort();

const rendererPluginSourceDirs = workspaceRendererPlugins
  .map((packageDir) => path.posix.join(packageDir, 'src/renderer'));

const rendererAppSourceDirs = [
  'apps/renderer/app',
  'apps/renderer/domains',
  'apps/renderer/shared',
];

const viteConfigPaths = workspaceRendererPlugins
  .map((packageDir) => path.posix.join(packageDir, 'vite.plugin.config.mts'))
  .filter((configPath) => fs.existsSync(path.join(root, configPath)));
const externalMapPath = 'packages/plugins/rendererHostExternalMap.mjs';
const rendererHtmlPath = 'index.html';

function readRepoFile(relativePath: string): string {
  return fs.readFileSync(path.join(root, relativePath), 'utf8');
}

function listRuntimeSourceFiles(relativeDir: string): string[] {
  const absoluteDir = path.join(root, relativeDir);
  const entries = fs.readdirSync(absoluteDir, { withFileTypes: true });
  const files: string[] = [];

  for (const entry of entries) {
    const relativePath = path.join(relativeDir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === '__tests__') continue;
      files.push(...listRuntimeSourceFiles(relativePath));
      continue;
    }
    if (!entry.isFile()) continue;
    if (!/\.(ts|tsx|vue)$/.test(entry.name)) continue;
    if (/\.(test|spec)\.(ts|tsx|vue)$/.test(entry.name)) continue;
    files.push(relativePath);
  }

  return files;
}

interface RuntimeImport {
  readonly moduleId: string;
  readonly namedImports: readonly string[];
}

function parseRuntimeImports(source: string): RuntimeImport[] {
  const imports: RuntimeImport[] = [];
  const importRegex = /import\s+(?!type\b)([\s\S]*?)\s+from\s+['"]([^'"]+)['"]/g;
  let match = importRegex.exec(source);
  while (match) {
    const importClause = match[1] ?? '';
    const moduleId = match[2] ?? '';
    imports.push({
      moduleId,
      namedImports: parseNamedImports(importClause),
    });
    match = importRegex.exec(source);
  }
  return imports;
}

function parseNamedImports(importClause: string): string[] {
  const namedBlock = /\{([\s\S]*?)\}/.exec(importClause)?.[1];
  if (!namedBlock) return [];

  return namedBlock
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item.length > 0 && !item.startsWith('type '))
    .map((item) => item.split(/\s+as\s+/)[0]?.trim() ?? '')
    .filter((item) => item.length > 0);
}

function collectRuntimeImports(): RuntimeImport[] {
  return rendererPluginSourceDirs
    .flatMap(listRuntimeSourceFiles)
    .flatMap((filePath) => parseRuntimeImports(readRepoFile(filePath)));
}

function collectRuntimeImportsByModule(moduleId: string): Set<string> {
  const names = new Set<string>();
  for (const runtimeImport of collectRuntimeImports()) {
    if (runtimeImport.moduleId !== moduleId) continue;
    for (const namedImport of runtimeImport.namedImports) {
      names.add(namedImport);
    }
  }
  return names;
}

function parseRuntimeExportNames(source: string): string[] {
  const names = new Set<string>();
  const declarationRegex = /export\s+(?:const|function|class)\s+([A-Za-z_$][\w$]*)/g;
  let declarationMatch = declarationRegex.exec(source);
  while (declarationMatch) {
    if (declarationMatch[1]) names.add(declarationMatch[1]);
    declarationMatch = declarationRegex.exec(source);
  }
  const exportRegex = /export\s+(?!type\b)\{([\s\S]*?)\}\s+from\s+['"][^'"]+['"]/g;
  let match = exportRegex.exec(source);
  while (match) {
    const exportBlock = match[1] ?? '';
    for (const rawItem of exportBlock.split(',')) {
      const item = rawItem.trim();
      if (!item) continue;
      const aliasMatch = /\bas\s+([A-Za-z_$][\w$]*)$/.exec(item);
      names.add(aliasMatch?.[1] ?? item.split(/\s+/)[0] ?? item);
    }
    match = exportRegex.exec(source);
  }
  return Array.from(names).sort();
}

async function readProtocolShim(url: string): Promise<string> {
  registerPluginProtocolHandler();
  const handler = protocolHandlers.get('plugin');
  if (!handler) throw new Error('Plugin protocol handler not registered');
  const response = await handler(new Request(url));
  expect(response.status, url).toBe(200);
  return response.text();
}

// 原生 ESM 链接真实协议响应，避免测试经由 Vite 别名直接读到 SDK。
function moduleUrl(source: string): string {
  return `data:text/javascript;base64,${Buffer.from(source).toString('base64')}`;
}

function rendererSdkUrl(specifier: string): string {
  return `plugin://host/plugin-renderer/${specifier.replace('@plugin/renderer/', '')}.js`;
}

function rendererHostExternalUrl(specifier: string): string {
  if (specifier === '@app/localization') {
    return 'plugin://host/app-localization.js';
  }
  return rendererSdkUrl(specifier);
}

describe('renderer plugin host external boundary', () => {
  it('由唯一 Renderer UI entry catalog 对账 package、provider、protocol、external 与 import map', () => {
    const packageJson = JSON.parse(readRepoFile('packages/renderer-ui/package.json')) as {
      readonly exports: Readonly<Record<string, string>>;
    };
    const hostModuleProviderSource = readRepoFile('apps/renderer/app/plugins/loader/hostModuleProvider.ts');
    const pluginProtocolSource = readRepoFile('src/electron-main/plugins/loader/pluginProtocol.ts');
    const rendererHtmlSource = readRepoFile(rendererHtmlPath);
    const moduleResolutionSpecifiers = new Set(
      RENDERER_MODULE_RESOLUTION_CATALOG.map(entry => entry.specifier),
    );

    expect(Object.keys(packageJson.exports).sort()).toEqual([
      ...rendererUiRuntimeEntries.map(entry => entry.packageExport),
      './package.json',
    ].sort());
    expect(pluginProtocolSource).toContain('rendererUiPluginRuntimeEntries.map');
    expect(hostModuleProviderSource).toContain('rendererUiPluginRuntimeEntries.map');

    for (const entry of rendererUiRuntimeEntries) {
      expect(packageJson.exports[entry.packageExport]).toBe(`./${entry.canonicalSource.replace('packages/renderer-ui/', '')}`);
      if (entry.cssOnly) {
        expect(entry.pluginRuntimeExternal).toBe(false);
        expect(hostRendererExternalUrls).not.toHaveProperty(entry.specifier);
        expect(rendererHtmlSource).not.toContain(`"${entry.specifier}"`);
        continue;
      }

      expect(moduleResolutionSpecifiers).toContain(entry.specifier);
      if (entry.pluginRuntimeExternal) {
        expect(hostModuleProviderSource).toContain(`from '${entry.specifier}'`);
      } else {
        expect(entry.hostModuleKey).toBeNull();
        expect(entry.protocolUrl).toBeNull();
        expect(hostRendererExternalUrls).not.toHaveProperty(entry.specifier);
        expect(hostModuleProviderSource).not.toContain(`from '${entry.specifier}'`);
      }
      expect(
        [...entry.namedExports].sort(),
        [
          `${entry.canonicalSource} 的运行时导出与 rendererUiRuntimeEntryCatalog.mjs 里 ${entry.specifier} 的 namedExports 不一致`,
          '（差异里 Expected 一侧是源码导出，Received 一侧是目录）。',
          '新增、改名或删除导出（例如新图标）时同步改 scripts/build/renderer-ui-runtime/rendererUiRuntimeEntryCatalog.mjs，',
          '按字母序登记：插件运行时只能拿到目录里登记过的名字，漏登记在开发环境不报错，到插件里才缺导出。',
        ].join(''),
      ).toEqual(
        parseRuntimeExportNames(readRepoFile(entry.canonicalSource)),
      );
    }

    for (const entry of rendererUiPluginRuntimeEntries) {
      expect(entry.protocolUrl).not.toBeNull();
      expect(hostRendererExternalUrls[entry.specifier]).toBe(entry.protocolUrl);
      expect(rendererHtmlSource).toContain(`"${entry.specifier}": "${entry.protocolUrl}"`);
    }
  });

  it('按 entry 交付策略 external 或 bundle 官方插件使用的 Renderer UI import', () => {
    const rendererUiEntriesBySpecifier = new Map(
      rendererUiRuntimeEntries.map(entry => [entry.specifier, entry]),
    );

    for (const runtimeImport of collectRuntimeImports()) {
      if (!runtimeImport.moduleId.startsWith('@linnya/renderer-ui')) continue;
      const entry = rendererUiEntriesBySpecifier.get(runtimeImport.moduleId);
      expect(entry, `Renderer UI entry missing: ${runtimeImport.moduleId}`).toBeDefined();
      for (const importedName of runtimeImport.namedImports) {
        expect(
          entry?.namedExports,
          `官方插件从 ${runtimeImport.moduleId} 导入了 ${importedName}，但 rendererUiRuntimeEntryCatalog.mjs 没有登记它：把名字加进该入口的 namedExports（按字母序）。`,
        ).toContain(importedName);
      }
      if (entry?.pluginRuntimeExternal) {
        expect(hostRendererExternalUrls).toHaveProperty(entry.specifier, entry.protocolUrl);
      } else {
        expect(hostRendererExternalUrls).not.toHaveProperty(entry?.specifier ?? '');
      }
    }
  });

  it('keeps app renderer imports on Vite-resolvable plugin SDK aliases', () => {
    const offenders = rendererAppSourceDirs
      .flatMap(listRuntimeSourceFiles)
      .filter((filePath) => readRepoFile(filePath).includes('src/plugin-sdk/renderer/'));

    expect(offenders).toEqual([]);
  });

  it('keeps desktop globals and private work references out of Base plugin source', () => {
    const files = listRuntimeSourceFiles('packages/plugins/base/src');
    const offenders = files.filter(file => {
      const source = readRepoFile(file);
      return /\bW-\d{4}\b/.test(source) ||
        (file.includes('/renderer/') && /\belectronAPI\b|media:\/\/load\//.test(source));
    });
    expect(offenders).toEqual([]);
  });

  it('maps every runtime @plugin/renderer import used by official plugins to host modules and plugin:// shims', () => {
    const runtimeImports = collectRuntimeImports();
    const usedSdkSpecifiers = Array.from(new Set(
      runtimeImports
        .map((runtimeImport) => runtimeImport.moduleId)
        .filter((moduleId) => moduleId.startsWith('@plugin/renderer/') || moduleId === '@app/localization'),
    )).sort();
    const hostModuleProviderSource = readRepoFile('apps/renderer/app/plugins/loader/hostModuleProvider.ts');
    const pluginProtocolSource = readRepoFile('src/electron-main/plugins/loader/pluginProtocol.ts');
    const externalMapSource = readRepoFile(externalMapPath);
    const rendererHtmlSource = readRepoFile(rendererHtmlPath);
    const viteConfigSources = viteConfigPaths.map(readRepoFile);

    expect(usedSdkSpecifiers).toContain('@plugin/renderer/workspaceNavigation');
    expect(usedSdkSpecifiers).toContain('@plugin/renderer/interactiveTool');
    expect(usedSdkSpecifiers).toContain('@plugin/renderer/imageAssetSource');
    expect(usedSdkSpecifiers).toContain('@plugin/renderer/documentMutationPort');

    for (const specifier of usedSdkSpecifiers) {
      const expectedUrl = rendererHostExternalUrl(specifier);
      expect(hostModuleProviderSource).toContain(`'${specifier}':`);
      expect(pluginProtocolSource).toContain(`buildNamedHostShim('${specifier}'`);
      expect(pluginProtocolSource).toContain(new URL(expectedUrl).pathname);
      expect(externalMapSource).toContain(`'${specifier}': '${expectedUrl}'`);
    }

    for (const viteConfigSource of viteConfigSources) {
      expect(viteConfigSource).toContain('../rendererHostExternalMap.mjs');
      expect(viteConfigSource).toContain('external: isHostRendererExternal');
      expect(viteConfigSource).toContain('paths: resolveHostRendererExternalUrl');
    }

    const subrunToolUiSpecifier = '@plugin/renderer/subrunToolUi';
    expect(rendererHtmlSource).toContain(
      `"${subrunToolUiSpecifier}": "${rendererSdkUrl(subrunToolUiSpecifier)}"`,
    );
    expect(rendererHtmlSource).not.toContain('@plugin/renderer/taskToolUi');

    const exportArtifactSpecifier = '@plugin/renderer/exportArtifact';
    expect(rendererHtmlSource).toContain(
      `"${exportArtifactSpecifier}": "${rendererSdkUrl(exportArtifactSpecifier)}"`,
    );

    const composerCommandSpecifier = '@plugin/renderer/composerCommandPort';
    const composerCommandUrl = rendererHostExternalUrl(composerCommandSpecifier);
    expect(hostModuleProviderSource).toContain(`'${composerCommandSpecifier}':`);
    expect(pluginProtocolSource).toContain(`buildNamedHostShim('${composerCommandSpecifier}'`);
    expect(pluginProtocolSource).toContain(new URL(composerCommandUrl).pathname);
    expect(externalMapSource).toContain(`'${composerCommandSpecifier}': '${composerCommandUrl}'`);

    const subrunSpecifier = '@plugin/renderer/conversationSubrunInvocationPort';
    const subrunUrl = rendererHostExternalUrl(subrunSpecifier);
    expect(hostModuleProviderSource).toContain(`'${subrunSpecifier}':`);
    expect(pluginProtocolSource).toContain(`buildNamedHostShim('${subrunSpecifier}'`);
    expect(pluginProtocolSource).toContain(new URL(subrunUrl).pathname);
    expect(externalMapSource).toContain(`'${subrunSpecifier}': '${subrunUrl}'`);
  });

  it('每个插件实际使用的Renderer SDK入口都具有明确external协议映射', () => {
    const modules = new Set(collectRuntimeImports().map(input => input.moduleId).filter(id => id.startsWith('@plugin/renderer/')));
    for (const id of modules) expect(hostRendererExternalUrls).toHaveProperty(id);
  });

  it('keeps named runtime imports exported by plugin://host renderer SDK shims', async () => {
    const sdkImportsByModule = new Map<string, Set<string>>();
    for (const runtimeImport of collectRuntimeImports()) {
      if (!runtimeImport.moduleId.startsWith('@plugin/renderer/') && runtimeImport.moduleId !== '@app/localization') continue;
      const names = sdkImportsByModule.get(runtimeImport.moduleId) ?? new Set<string>();
      for (const namedImport of runtimeImport.namedImports) {
        names.add(namedImport);
      }
      sdkImportsByModule.set(runtimeImport.moduleId, names);
    }

    for (const [specifier, importedNames] of sdkImportsByModule) {
      const exports = parseRuntimeExportNames(await readProtocolShim(rendererHostExternalUrl(specifier)));
      for (const importedName of importedNames) {
        expect(exports, `${specifier} must export ${importedName}`).toContain(importedName);
      }
    }
  });

  it('没有打开请求时按需加载编辑器，磁盘插件首次导入后可同步创建和替换正文', async () => {
    const specifier = '@plugin/renderer/embeddedMarkdownEditor';
    const load = vi.fn(() => vi.importActual(specifier));
    vi.doMock(specifier, load);
    try {
      const { installRendererPluginHostModules } = await import('./hostModuleProvider');
      installRendererPluginHostModules();
      await vi.dynamicImportSettled();
      expect(load).not.toHaveBeenCalled();

      const url = moduleUrl(await readProtocolShim(rendererSdkUrl(specifier)));
      const plugin = `import { createEmbeddedMarkdownEditor, parseEmbeddedMarkdown, serializeEmbeddedMarkdown } from ${JSON.stringify(url)};
        const editor = createEmbeddedMarkdownEditor({
          element: document.createElement('div'), label: '正文', content: parseEmbeddedMarkdown('旧稿'), onUpdate() {},
        });
        editor.replaceContent(parseEmbeddedMarkdown('新稿'));
        export const markdown = serializeEmbeddedMarkdown(editor.readContent());
        editor.destroy();`;
      const [result]: unknown[] = await Promise.all([
        import(/* @vite-ignore */ moduleUrl(plugin)),
        import(/* @vite-ignore */ url),
      ]);
      expect(result).toMatchObject({ markdown: '新稿' });
      expect(load).toHaveBeenCalledOnce();
    } finally {
      delete window.__LINNYA_RENDERER_PLUGIN_HOST_MODULES__;
      vi.doUnmock(specifier);
    }
    // 按需加载正是被测行为，完整编辑器模块图（Tiptap / ProseMirror）只能在测试体内冷导入；
    // GitHub 分片冷启动时这一步实测超过默认 5 秒，不能挪到文件顶部静态导入。
  }, 30_000);

  it('文件等待注册时并行预热编辑器，预热失败不影响插件导入其他能力', async () => {
    const specifier = '@plugin/renderer/embeddedMarkdownEditor';
    const failure = new Error('编辑器加载失败');
    const load = vi.fn(async () => { throw failure; });
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.doMock(specifier, load);
    let finishRegistration!: () => void;
    const ready = trackInitialDocumentRegistration(new Promise<void>(resolve => { finishRegistration = resolve; }));
    try {
      const { installRendererPluginHostModules } = await import('./hostModuleProvider');
      beginProjectFileNavigation('drawing');
      installRendererPluginHostModules();
      await vi.dynamicImportSettled();
      expect(load).toHaveBeenCalledOnce();
      const url = moduleUrl(await readProtocolShim(rendererSdkUrl('@plugin/renderer/documentPreview')));
      const preview: unknown = await import(/* @vite-ignore */ url);
      expect(preview).toHaveProperty('mountDocumentPreview', expect.any(Function));
    } finally {
      finishRegistration();
      await ready;
      warning.mockRestore();
      delete window.__LINNYA_RENDERER_PLUGIN_HOST_MODULES__;
      vi.doUnmock(specifier);
    }
  });

  it('重型组件加载失败只拒绝对应的导入，其他插件仍能取得原组件', async () => {
    const failure = new Error('加载组件失败');
    const link = { name: 'WorkspaceRefLink' };
    vi.stubGlobal('__LINNYA_RENDERER_PLUGIN_HOST_MODULES__', {
      modules: {
        '@plugin/renderer/subrunToolUi': async () => { throw failure; },
        '@plugin/renderer/referenceLinkUi': async () => ({ WorkspaceRefLink: link }),
      },
    });
    try {
      const subrunUrl = moduleUrl(await readProtocolShim(rendererSdkUrl('@plugin/renderer/subrunToolUi')));
      const linkUrl = moduleUrl(await readProtocolShim(rendererSdkUrl('@plugin/renderer/referenceLinkUi')));
      await expect(import(/* @vite-ignore */ subrunUrl)).rejects.toBe(failure);
      const reference: unknown = await import(/* @vite-ignore */ linkUrl);
      expect(reference).toHaveProperty('WorkspaceRefLink', link);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('文档引用只读SDK的完整公开函数均进入本模块shim，包括尚无插件消费者的新入口', async () => {
    const specifier = '@plugin/renderer/documentReferences';
    const exports = parseRuntimeExportNames(await readProtocolShim(rendererSdkUrl(specifier)));
    const contract = readRepoFile('packages/plugin-host-contract/renderer/documentReferences.ts');
    for (const match of contract.matchAll(/export declare function (\w+)/g)) expect(exports).toContain(match[1]);
  });

  it('maps Vue and Pinia singletons to plugin://host URLs instead of browser bare specifiers', async () => {
    const runtimeModuleIds = new Set(collectRuntimeImports().map((runtimeImport) => runtimeImport.moduleId));
    const externalMapSource = readRepoFile(externalMapPath);
    const vueRuntimeImports = collectRuntimeImportsByModule('vue');
    const piniaRuntimeImports = collectRuntimeImportsByModule('pinia');

    expect(runtimeModuleIds.has('vue')).toBe(true);
    expect(runtimeModuleIds.has('pinia')).toBe(true);
    // 检查浏览器实际收到的 ESM，而非锁定 Host 是手写还是生成导出名单。
    for (const [moduleName, importedNames] of [
      ['vue', vueRuntimeImports],
      ['pinia', piniaRuntimeImports],
    ] as const) {
      const exportedNames = parseRuntimeExportNames(await readProtocolShim(`plugin://host/${moduleName}.js`));
      for (const importedName of importedNames) {
        expect(exportedNames, `${moduleName} must export ${importedName}`).toContain(importedName);
      }
    }

    expect(externalMapSource).toContain("vue: 'plugin://host/vue.js'");
    expect(externalMapSource).toContain("pinia: 'plugin://host/pinia.js'");
    expect(externalMapSource).toContain('Object.prototype.hasOwnProperty.call(hostRendererExternalUrls, id)');
    expect(externalMapSource).not.toContain("id.startsWith('@plugin/renderer/')");
  });

});
