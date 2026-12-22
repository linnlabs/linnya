import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { build } from 'esbuild';
import { expect, it, vi } from 'vitest';
import type { CanonicalInferencePort } from '@linnlabs/linnkit/ports';
import { createScriptedInferenceHarness } from '@linnlabs/linnkit/testkit';
import { pluginWorkerSdkAliases } from '../../../scripts/build/plugin-worker-sdk.mjs';
import * as databaseModule from 'src/electron-main/services/database';
import { installPluginWorkerRuntime } from 'src/app-hosts/linnya/adapters/plugin-worker-queue/ports/pluginWorkerRuntime';
import { registeredBackendPluginDirectories } from 'src/app-hosts/linnya/plugin-registry/registeredPluginDirectories';
import {
  clearPluginRuntimeStateForTests,
  setPluginRuntimeStateForTests,
} from 'src/app-hosts/linnya/plugin-registry/pluginRuntimeState';
import { KNOWLEDGE_BASE_SCHEMAS, KNOWLEDGE_GRAPH_SCHEMAS } from '../knowledge/src/backend/database/schemas';
import { BlockType } from '../knowledge/src/backend/domain/block';
import { createDocument } from '../knowledge/src/backend/domain/document';
import { BetterSqliteMetadataRepository } from '../knowledge/src/backend/infrastructure/sqlite/better-sqlite-metadata.repository';
import { KnowledgeQueues } from '../knowledge/src/backend/queue/orchestration/KnowledgeQueues';
import { createKnowledgeActivityOwner } from '../knowledge/src/backend/runtime/orchestration/createKnowledgeActivityOwner';

// 只替换供应商。抽取 Worker、插件队列、Worker 协议和用量表都是正式实现。
const provider = vi.hoisted((): { port?: CanonicalInferencePort } => ({}));
vi.mock(
  'src/app-hosts/linnya/adapters/inference/orchestration/createDefaultHostInferencePort',
  async importOriginal => ({
    ...(await importOriginal<
      typeof import('src/app-hosts/linnya/adapters/inference/orchestration/createDefaultHostInferencePort')
    >()),
    createDefaultHostInferencePort: () => provider.port,
  })
);

it('图谱抽取在 Worker 里请求模型，结果落库，用量按插件用途记入工作区', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'knowledge-graph-usage-'));
  const cache = path.resolve('node_modules/.cache');
  await mkdir(cache, { recursive: true });
  const host = await mkdtemp(path.join(cache, 'knowledge-graph-usage-'));
  const artifact = path.join(root, 'artifact');
  const sources = path.join(root, 'sources');
  const bundle = { bundle: true, platform: 'node', format: 'cjs', target: 'node24', logLevel: 'silent' } as const;
  const bootstrap = path.join(host, 'plugin-runtime.worker.cjs');
  await build({
    ...bundle,
    entryPoints: [path.resolve('src/infra/task-queue/workers/plugin-runtime.worker.ts')],
    outfile: bootstrap,
  });
  const workers = path.join(artifact, 'dist/backend/workers');
  await build({
    ...bundle,
    entryPoints: [path.resolve('packages/plugins/knowledge/src/backend/workers/graphExtraction.worker.ts')],
    outfile: path.join(workers, 'graphExtraction.worker.cjs'),
    alias: pluginWorkerSdkAliases(process.cwd()),
    external: ['better-sqlite3'],
  });
  // 三条队列一起创建并核对入口存在，本例不派发另外两种任务。
  for (const name of ['knowledgeIngestion', 'graphIndexing']) {
    await writeFile(path.join(workers, `${name}.worker.cjs`), '');
  }

  const database = new databaseModule.DatabaseService(path.join(root, 'workspace.sqlite'));
  database.initialize();
  const db = database.getDb();
  for (const ddl of [...KNOWLEDGE_BASE_SCHEMAS, ...KNOWLEDGE_GRAPH_SCHEMAS]) db.exec(ddl);
  vi.spyOn(databaseModule, 'getDatabaseService').mockReturnValue(database);
  registeredBackendPluginDirectories.set('knowledge', artifact);
  setPluginRuntimeStateForTests({ enabledPluginIds: ['knowledge'] });
  const disposeRuntime = installPluginWorkerRuntime(bootstrap);
  provider.port = createScriptedInferenceHarness([
    {
      contentChunks: [
        JSON.stringify([
          { chunk_id: 'paragraph', entities: [{ name: 'Apple' }, { name: 'iPhone' }], edges: [] },
        ]),
      ],
      canonicalUsage: {
        inputTokens: 120, outputTokens: 30, source: 'provider-response-usage', confidence: 'actual',
      },
    },
  ]).getInferencePort();
  const activity = createKnowledgeActivityOwner();
  const queues = new KnowledgeQueues({
    activity,
    resolveVectorUrl: async () => 'http://127.0.0.1:49200',
    paths: {
      sotDirectory: sources,
      originalsDirectory: path.join(root, 'originals'),
      temporaryDirectory: path.join(root, 'jobs'),
    },
  });
  try {
    const metadata = new BetterSqliteMetadataRepository(db);
    db.prepare("INSERT INTO knowledge_bases(id,name,created_at) VALUES ('kb','Library',0)").run();
    await metadata.addDocument(createDocument('doc', 'kb', 'doc.md', 10));
    await mkdir(sources, { recursive: true });
    await writeFile(path.join(sources, 'doc.source.json'), JSON.stringify({
      doc_id: 'doc', doc_title: 'doc', metadata: {},
      content_blocks: { paragraph: { block_type: BlockType.PARAGRAPH, text: 'Apple produces the iPhone.' } },
      structure: { root: ['paragraph'] },
    }));
    const completed = new Promise((resolve, reject) => {
      queues.once('graphExtraction:taskCompleted', resolve);
      queues.once('graphExtraction:taskFailed', event => reject(new Error(event.error)));
    });
    await queues.addGraphExtractionTask({ taskId: 'graph', kbId: 'kb', docId: 'doc', llmModelId: 'extractor' });
    await completed;

    expect(db.prepare('SELECT count(*) AS nodes FROM knowledge_graph_nodes').get()).toEqual({ nodes: 2 });
    expect(db.prepare('SELECT * FROM one_shot_usage').all()).toMatchObject([
      {
        purpose: 'knowledge.graph_extraction', model_id: 'extractor',
        calls: 1, successes: 1, input_tokens: 120, output_tokens: 30,
      },
    ]);
  } finally {
    await queues.shutdown();
    await activity.drain();
    disposeRuntime();
    registeredBackendPluginDirectories.delete('knowledge');
    clearPluginRuntimeStateForTests();
    vi.restoreAllMocks();
    database.close();
    await rm(root, { recursive: true, force: true });
    await rm(host, { recursive: true, force: true });
  }
}, 20_000);
