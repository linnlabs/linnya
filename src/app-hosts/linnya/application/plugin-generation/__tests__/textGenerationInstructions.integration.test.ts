import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import type { CanonicalInferencePort } from '@linnlabs/linnkit/ports';
import { createScriptedInferenceHarness } from '@linnlabs/linnkit/testkit';
import { GENERATION_BEGIN_CHANNEL, GENERATION_DECIDE_CHANNEL, GenerationReplySchema } from '@app/schemas';
import { clearBackendPluginIpcHandlersForPlugin, registerBackendPluginIpcHandler } from '@plugin/backend/pluginIpcRuntime';
import { submitPluginGeneration, type PluginGenerationRequest } from '@plugin/backend/pluginGeneration';
import { createProjectLifecycle } from 'src/domains/projects';
import { DatabaseService } from 'src/electron-main/services/database';
import { createBackendRendererRequestRegistry } from '../../../adapters/backend-renderer-requests';
import { registerPluginInvokeRequest } from '../../../adapters/backend-renderer-requests/orchestration/registerPluginInvokeRequest';
import { clearPluginRuntimeStateForTests, setPluginRuntimeStateForTests } from '../../../plugin-registry/pluginRuntimeState';
import { backendPluginRegistry } from '../../../plugin-registry/registry';

// 只替换供应商。确认、请求校验、执行和写回都是正式实现。
const provider = vi.hoisted((): { port?: CanonicalInferencePort } => ({}));
vi.mock('../../../adapters/inference/orchestration/createDefaultHostInferencePort', async importOriginal => ({
  ...await importOriginal<typeof import('../../../adapters/inference/orchestration/createDefaultHostInferencePort')>(),
  createDefaultHostInferencePort: () => provider.port,
}));

let fixtureCount = 0;
async function openFixture() {
  const directory = mkdtempSync(join(tmpdir(), 'linnya-generation-instructions-'));
  const database = new DatabaseService(join(directory, 'workspace.sqlite'));
  const pluginId = `generation-instructions-fixture-${++fixtureCount}`;
  const channel = 'fill';
  const saved = new Map<string, unknown>();
  let request: PluginGenerationRequest | undefined;
  database.initialize();
  const db = database.getDb();
  const projectId = createProjectLifecycle(db).create({ name: 'Table' });
  const ai = createScriptedInferenceHarness(() => ({
    contentChunks: ['已填写'], finishReason: 'stop',
    canonicalUsage: { inputTokens: 10, outputTokens: 4, source: 'provider-response-usage', confidence: 'actual' },
  }));
  provider.port = ai.getInferencePort();
  registerBackendPluginIpcHandler(pluginId, channel, async event => {
    if (!request) throw new Error('缺少生成请求');
    const start = await submitPluginGeneration(event, request, async (id, output) => { saved.set(id, output); });
    if (start.status !== 'started') return start.status;
    await start.batch.settled();
    return start.batch.progress().items;
  });
  backendPluginRegistry.register({ meta: { id: pluginId, name: 'Table', version: '1.0.0',
    description: 'Instructions fixture', developer: 'Fixture', builtin: true }, ipc: { channels: [channel], register() {} } });
  setPluginRuntimeStateForTests({ enabledPluginIds: [pluginId] });
  const registry = createBackendRendererRequestRegistry();
  registerPluginInvokeRequest(registry, () => db, async () => {});
  const context = { rendererSessionId: 'fixture-window', signal: new AbortController().signal };
  return {
    ai,
    projectId,
    saved,
    async run(next: PluginGenerationRequest) {
      request = next;
      const prompt = GenerationReplySchema.parse(
        await registry.invoke(GENERATION_BEGIN_CHANNEL, [{ pluginId, channel, payload: {} }], context));
      if (prompt.stage !== 'confirm') return prompt;
      return GenerationReplySchema.parse(await registry.invoke(
        GENERATION_DECIDE_CHANNEL, [{ id: prompt.id, answer: { modelId: 'column-model' } }], context));
    },
    close() {
      clearPluginRuntimeStateForTests();
      clearBackendPluginIpcHandlersForPlugin(pluginId);
      database.close();
      rmSync(directory, { recursive: true, force: true });
    },
  };
}

it('带固定说明时先发 system 再原样发送用户提示词，不带说明时只发用户提示词', async () => {
  const fixture = await openFixture();
  try {
    const instructions = '只返回一个值。';
    const withInstructions = await fixture.run({
      projectId: fixture.projectId, kind: 'text', maxConcurrency: 1,
      instructions, items: [{ id: 'a', prompt: '用户写的提示词' }],
    });
    expect(withInstructions).toMatchObject({ stage: 'result', value: [{ id: 'a', state: 'completed' }] });
    expect(fixture.ai.getCalls()[0]?.messages).toEqual([
      { role: 'system', content: instructions },
      { role: 'user', content: [{ type: 'text', text: '用户写的提示词' }] },
    ]);
    const withoutInstructions = await fixture.run({
      projectId: fixture.projectId, kind: 'text', maxConcurrency: 1,
      items: [{ id: 'b', prompt: '只有用户提示词' }],
    });
    expect(withoutInstructions).toMatchObject({ stage: 'result', value: [{ id: 'b', state: 'completed' }] });
    expect(fixture.ai.getCalls()[1]?.messages).toEqual([
      { role: 'user', content: [{ type: 'text', text: '只有用户提示词' }] },
    ]);
  } finally {
    fixture.close();
  }
});

it('空白固定说明整次请求被拒，不弹确认也不调用模型', async () => {
  const fixture = await openFixture();
  try {
    const reply = await fixture.run({
      projectId: fixture.projectId, kind: 'text', maxConcurrency: 1,
      instructions: '   ', items: [{ id: 'a', prompt: '用户写的提示词' }],
    });
    expect(reply).toEqual({ stage: 'result', value: 'invalid_request' });
    expect(fixture.ai.getCalls()).toEqual([]);
    expect(fixture.saved.size).toBe(0);
  } finally {
    fixture.close();
  }
});
