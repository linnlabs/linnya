import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import type { CanonicalInferencePort } from '@linnlabs/linnkit/ports';
import { createScriptedInferenceHarness } from '@linnlabs/linnkit/testkit';
import { GENERATION_BEGIN_CHANNEL, GENERATION_DECIDE_CHANNEL, GenerationReplySchema } from '@app/schemas';
import { clearBackendPluginIpcHandlersForPlugin, registerBackendPluginIpcHandler } from '@plugin/backend/pluginIpcRuntime';
import { submitPluginGeneration } from '@plugin/backend/pluginGeneration';
import { createProjectLifecycle } from 'src/domains/projects';
import { DatabaseService } from 'src/electron-main/services/database';
import { createBackendRendererRequestRegistry } from '../../../adapters/backend-renderer-requests';
import { registerPluginInvokeRequest } from '../../../adapters/backend-renderer-requests/orchestration/registerPluginInvokeRequest';
import { clearPluginRuntimeStateForTests, setPluginRuntimeStateForTests } from '../../../plugin-registry/pluginRuntimeState';
import { backendPluginRegistry } from '../../../plugin-registry/registry';

// 只替换供应商。确认、批次执行、写回和用量表都是正式实现。
const provider = vi.hoisted((): { port?: CanonicalInferencePort } => ({}));
vi.mock('../../../adapters/inference/orchestration/createDefaultHostInferencePort', async importOriginal => ({
  ...await importOriginal<typeof import('../../../adapters/inference/orchestration/createDefaultHostInferencePort')>(),
  createDefaultHostInferencePort: () => provider.port,
}));

it('AI 列一批里有成功也有内容拦截，逐项交回结果并按次数和用量入账', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'linnya-generation-usage-'));
  const database = new DatabaseService(join(directory, 'workspace.sqlite'));
  const pluginId = 'generation-usage-fixture';
  const channel = 'fill';
  const saved = new Map<string, unknown>();
  try {
    database.initialize();
    const db = database.getDb();
    provider.port = createScriptedInferenceHarness(({ messages }) => {
      const blocked = JSON.stringify(messages).includes('blocked');
      return {
        contentChunks: [blocked ? '半句' : '已填写'], finishReason: blocked ? 'content_filter' : 'stop',
        canonicalUsage: { inputTokens: 10, outputTokens: 4, source: 'provider-response-usage', confidence: 'actual' },
      };
    }).getInferencePort();
    const projectId = createProjectLifecycle(db).create({ name: 'Table' });
    registerBackendPluginIpcHandler(pluginId, channel, async event => {
      const start = await submitPluginGeneration(event, {
        projectId, kind: 'text', maxConcurrency: 2,
        items: [{ id: 'a', prompt: 'first' }, { id: 'b', prompt: 'blocked' }, { id: 'c', prompt: 'third' }],
      }, async (id, output) => { saved.set(id, output); });
      if (start.status !== 'started') return start.status;
      await start.batch.settled();
      return start.batch.progress().items;
    });
    backendPluginRegistry.register({ meta: { id: pluginId, name: 'Table', version: '1.0.0',
      description: 'Usage fixture', developer: 'Fixture', builtin: true }, ipc: { channels: [channel], register() {} } });
    setPluginRuntimeStateForTests({ enabledPluginIds: [pluginId] });
    const registry = createBackendRendererRequestRegistry();
    registerPluginInvokeRequest(registry, () => db, async () => {});
    const context = { rendererSessionId: 'fixture-window', signal: new AbortController().signal };
    const prompt = GenerationReplySchema.parse(
      await registry.invoke(GENERATION_BEGIN_CHANNEL, [{ pluginId, channel, payload: {} }], context));
    if (prompt.stage !== 'confirm') throw new Error('expected generation prompt');
    const reply = await registry.invoke(
      GENERATION_DECIDE_CHANNEL, [{ id: prompt.id, answer: { modelId: 'column-model' } }], context);

    expect(reply).toMatchObject({ stage: 'result', value: [
      { id: 'a', state: 'completed' },
      { id: 'b', state: 'failed', reason: 'provider_rejected' },
      { id: 'c', state: 'completed' },
    ] });
    expect([...saved.keys()].sort()).toEqual(['a', 'c']);
    expect(db.prepare('SELECT * FROM one_shot_usage').all()).toMatchObject([{
      purpose: 'plugin_generation', model_id: 'column-model', calls: 3, successes: 2, failures: 1, input_tokens: 30,
    }]);
  } finally {
    clearPluginRuntimeStateForTests();
    clearBackendPluginIpcHandlersForPlugin(pluginId);
    database.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
