import assert from 'node:assert/strict';
import { access, readFile, realpath } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { createToolContextFixture } from '@linnlabs/linnkit/testkit';
import Database from 'better-sqlite3';
import { buildPluginSkillSourceRootsForRuntime } from '../../../../../src/app-hosts/linnya/plugin-registry/builtin';
import { adaptDocumentTypeBackendDatabase } from '../../../../../src/app-hosts/linnya/plugin-registry/documentTypeBackendDatabaseAdapter';
import { setPluginRuntimeStateForTests } from '../../../../../src/app-hosts/linnya/plugin-registry/pluginRuntimeState';
import type { PluginBackendContribution } from '../../../../../src/app-hosts/linnya/plugin-registry/types';
import { loadBackendPluginsFromDisk } from '../../../../../src/electron-main/plugins/loader/diskPluginLoader';
import { adaptPluginMigrationDatabase } from '../../../../../src/features/plugins/infrastructure/sqlite/plugin-migration.runner';

function readCatalog(plugin: PluginBackendContribution, root: string) {
  return {
    tools: plugin.toolClasses?.map(Tool => {
      const tool = new Tool();
      return { ...tool.getMetadata(), streaming: tool.streaming };
    }),
    decorators: plugin.toolContextDecorators?.map(item => item.toolNames),
    agents: plugin.agentDefinitions?.map(({ task, ...agent }) => ({
      ...agent,
      prompt: task?.systemPromptBuilder?.({ query: '设计一页封面', promptKey: agent.promptKey }),
    })),
    fences: plugin.agentFences?.map(({ formatter, ...fence }) => ({
      ...fence, selection: formatter('标题', {}),
    })),
    documents: plugin.documentTypeHooks?.map(hook => ({
      type: hook.docType, name: hook.displayName, enabled: hook.isEnabled?.(),
      extension: hook.fileExtension, extensions: hook.fileExtensions, views: hook.systemViews,
    })),
    // 磁盘插件由宿主追加安装目录里的技能，插件本身只为源码态提供额外目录。
    skills: buildPluginSkillSourceRootsForRuntime({
      enabledIds: new Set(['slides']),
      pluginDirsById: new Map([['slides', root]]),
      contributionRoots: plugin.skillResourceRoots?.map(root => ({ pluginId: 'slides', root })),
    }),
  };
}

const source = 'const title = "首次读取";';

function prepareDocument(db: Database.Database, plugin: PluginBackendContribution) {
  const adapter = adaptPluginMigrationDatabase(db);
  const { pluginMigrations, documentTypeHooks } = plugin;
  assert(pluginMigrations && documentTypeHooks);
  db.exec('CREATE TABLE workspace_nodes(id TEXT PRIMARY KEY, project_id TEXT, type TEXT, deleted_at INTEGER)');
  db.prepare("INSERT INTO workspace_nodes VALUES ('deck', 'project', ?, NULL)").run(documentTypeHooks[0].docType);
  db.transaction(() => {
    for (const migration of pluginMigrations) migration.up(adapter);
    db.prepare(`INSERT INTO presentation_documents
      (node_id, current_revision_id, current_revision, deck_source, source_hash, deck_spec_json,
       pptx_buffer, title, slide_count, created_at, updated_at)
      VALUES ('deck', 'first', 1, ?, 'hash', '{}', X'00', '封面', 1, 1, 1)`).run(source);
    db.prepare(`INSERT INTO presentation_revisions
      (id, node_id, revision, source_hash, storage_kind, source_checkpoint, patch_bytes, created_at, origin)
      VALUES ('first', 'deck', 1, 'hash', 'checkpoint', ?, 0, 1, 'create')`).run(source);
  })();
}

/** 项目概览统计字数、全项目搜索读源码时都会问到演示稿，这时用户还没有用它。 */
function readWithoutEngine(plugin: PluginBackendContribution, db: Database.Database) {
  const hook = plugin.documentTypeHooks?.[0];
  assert(hook?.readVfsContent && hook.readProjectCharCount);
  const reader = adaptDocumentTypeBackendDatabase(db);
  const doc = hook.readVfsContent({ db: reader, nodeId: 'deck', nodeName: '封面', nodePath: '/封面.slides' });
  assert.equal(doc?.text, source);
  assert.equal(hook.readProjectCharCount({ db: reader, projectId: 'project' }), source.length);
}

async function firstUse(trigger: string, plugin: PluginBackendContribution, root: string) {
  if (trigger === 'tool') {
    const tool = plugin.toolClasses?.map(Tool => new Tool()).find(item => item.name === 'ppt_plan');
    const decorator = plugin.toolContextDecorators?.find(item => item.toolNames.includes('ppt_plan'));
    assert(tool && decorator);
    const args = {
      title: '封面', pages: [{ title: '主题', content: '演示计划' }],
      visualDirection: { concept: '纸张', composition: '居中', signature: '红色标题' },
    };
    const context = createToolContextFixture();
    assert(tool['validateArguments'](args).success);
    await decorator.decorate(context, { toolName: tool.name, args });
    const output = await tool.run(args, context);
    assert.partialDeepStrictEqual(JSON.parse(output), { data: { pageCount: 1 }, control: { requireUser: true } });
    assert(tool.getExecutionSummary);
    assert.match(tool.getExecutionSummary(output), /封面/u);
  } else {
    assert.equal(trigger, 'cli');
    assert(plugin.pluginCli);
    const help = plugin.pluginCli.prepare({ argv: ['--help'], invocationId: 'smoke', conversationRoot: root });
    assert.equal(help.status, 'completed');
    assert.equal(help.result.exitCode, 0);
    assert.match(help.result.stdout, /inspect/u);
  }
}

async function run() {
  const root = await realpath(process.argv[2]);
  const trigger = process.argv[3];
  const app: { version: string } = JSON.parse(await readFile('package.json', 'utf8'));
  const options = { directPluginDirs: [root], appVersion: app.version };
  setPluginRuntimeStateForTests({ enabledPluginIds: ['slides'] });
  const [{ contribution, manifest }] = loadBackendPluginsFromDisk(options);
  const requireFromPlugin = createRequire(path.join(root, 'plugin.json'));
  assert(manifest.entry.backend);
  const fullPath = requireFromPlugin.resolve(manifest.entry.backend);
  const { ipc, runtimeEffects } = contribution;
  assert(ipc && runtimeEffects);
  const db = new Database(':memory:');
  try {
    prepareDocument(db, contribution);
    const channels = new Set<string>();
    ipc.register({ getServices: () => ({ databaseService: { getDb: () => db } }) },
      (_owner, channel) => channels.add(channel));
    assert.deepEqual(channels, new Set(ipc.channels));
    for (const effect of runtimeEffects) await effect.activate();
    const catalog = readCatalog(contribution, root);
    assert.equal(catalog.tools?.length, 4);
    assert(catalog.agents?.[0].prompt);
    assert(catalog.documents?.[0].enabled);
    await access(path.join(catalog.skills[0].root, 'slides-design/SKILL.md'));
    readWithoutEngine(contribution, db);
    assert.equal(requireFromPlugin.cache[fullPath], undefined, '还没有用到演示稿就执行了完整后端');

    // 两端都收集垃圾，测量第一次业务调用留下的堆增量。对照组后读，避免提前预热完整入口。
    assert(global.gc);
    global.gc();
    const before = process.memoryUsage().heapUsed;
    const start = performance.now();
    await firstUse(trigger, contribution, root);
    const elapsed = performance.now() - start;
    global.gc();
    const heap = process.memoryUsage().heapUsed - before;
    assert(requireFromPlugin.cache[fullPath]);
    const [full] = loadBackendPluginsFromDisk({ ...options, loadFullBackendForMigration: true });
    assert.deepEqual(catalog, readCatalog(full.contribution, root));
    console.log(`[slides-artifact] ${trigger} ${elapsed.toFixed(2)} ms, heap +${(heap / 1024 ** 2).toFixed(2)} MiB`);
  } finally {
    for (const effect of runtimeEffects) await effect.deactivate('host-shutdown');
    db.close();
  }
}

void run().catch(error => { console.error(error); process.exitCode = 1; });
