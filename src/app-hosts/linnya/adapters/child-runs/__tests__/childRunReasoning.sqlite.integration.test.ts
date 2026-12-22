import { createProjectLifecycle } from 'src/domains/projects';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RunIdSchema, ToolCallIdSchema, runIdFromSubrunId } from '@linnlabs/linnkit/contracts';
import { CommandAgentRunIdSchema } from '@app/schemas/commands';
import { execution, graph, telemetry } from '@linnlabs/linnkit/runtime-kernel';
import type { ScriptedLlmTurn } from '@linnlabs/linnkit/testkit';
import { modelCatalog, type ModelConfig } from 'src/domains/model-catalog';
import { resetAgentRuntimeSingletonsForTest } from 'src/electron-main/services/agentRuntimeSingletons';
import { RunDescriptorSchema, type RunDescriptor } from '../../../application/run-resumption';
import { captureRuntimeCompatibility } from '../../../application/run-resumption/functions/runtimeCompatibility';
import { findRegisteredAgentDefinitionByPromptKey } from '../../../agent-registry/agentDefinitionResolver';
import type { AgentConfiguration, AgentDefinition } from '../../../agent-registry/types';
import {
  clearPluginRuntimeStateForTests,
  setPluginRuntimeStateForTests,
} from '../../../plugin-registry/pluginRuntimeState';
import {
  createDurableFlowHarness,
  installRecoveryModelFixture,
} from '../../flow/__test-helpers__/createDurableFlowHarness';
import { runnableDefinitionToAgentSpec } from '../../runtime/agentDefinitionToAgentSpec';
import {
  DEFAULT_COMMAND_PERMISSION_SETTINGS,
  serializeCommandPermissionSettings,
} from 'src/domains/commands/features/permission-settings';
import { resolveCommandRunPermissionContext } from '../../context-injection/commandRunPermissionContextBinding';
import { createLinnyaChildRunInvoker, toChildRunAgentConfig } from '../childRunInvokerFactory';
import { createRegisteredChildRunInvoker } from '../registeredSubagentInvoker';

const conversationId = 'child-reasoning-conversation';
const parentRunId = RunIdSchema.parse('child-reasoning-parent');
const subrunId = 'child-reasoning';
const childRunId = runIdFromSubrunId(subrunId);
const parentModelId = 'scripted-test-model';
const fixedModelId = 'fixed-other-model';
let directory: string;
const closers: Array<() => void> = [];

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'linnya-child-reasoning-'));
  setPluginRuntimeStateForTests({
    installedPluginIds: ['platform'],
    enabledPluginIds: ['platform'],
  });
  installRecoveryModelFixture({ supported_efforts: ['low', 'high'], default_effort: 'high' });
  const model = modelCatalog.getModel(parentModelId);
  if (!model) throw new Error('Missing scripted parent model');
  const fixedModel: ModelConfig = {
    ...model,
    id: fixedModelId,
    model_name: fixedModelId,
    reasoning: { supported_efforts: ['high'], default_effort: 'high' },
  };
  vi.mocked(modelCatalog.getModel).mockImplementation(id =>
    id === parentModelId ? model : id === fixedModelId ? fixedModel : undefined
  );
});

afterEach(async () => {
  await new Promise(resolve => setTimeout(resolve, 0));
  for (const close of closers.splice(0).reverse()) close();
  resetAgentRuntimeSingletonsForTest();
  clearPluginRuntimeStateForTests();
  vi.restoreAllMocks();
  rmSync(directory, { recursive: true, force: true });
});

async function open(turns: ScriptedLlmTurn[]) {
  const fixture = await createDurableFlowHarness(join(directory, 'workspace.sqlite'), turns);
  closers.push(fixture.close);
  return fixture;
}
type Fixture = Awaited<ReturnType<typeof open>>;

function parentCommandPermission(level: 'read_only' | 'standard' | 'full_access') {
  return resolveCommandRunPermissionContext({
    runOwner: {},
    executionKind: 'start',
    rootAgentRunId: CommandAgentRunIdSchema.parse(parentRunId),
    settingsPort: {
      read: () => ({
        status: 'found',
        serialized: serializeCommandPermissionSettings(DEFAULT_COMMAND_PERMISSION_SETTINGS),
      }),
      write: () => ({ status: 'written' }),
    },
    readConversation: () => ({ permission_level: level, revision: 1 }),
    now: () => 1,
  });
}

async function seedParent(
  fixture: Fixture,
  projectId?: string,
  commandPermission: RunDescriptor['commandPermission'] = {
    status: 'unavailable',
    code: 'permission_settings_unavailable',
    reason: 'run_snapshot_missing',
  },
  imageGenerationModelId?: string,
) {
  const definition = findRegisteredAgentDefinitionByPromptKey('default');
  if (!definition) throw new Error('Missing parent definition');
  await fixture.eventStore.ensureConversation(conversationId, [], projectId);
  const descriptor = RunDescriptorSchema.parse({
    schemaVersion: 1,
    runId: parentRunId,
    conversationId,
    turnId: 'parent-reasoning-turn',
    createdAt: 1,
    agentSpec: runnableDefinitionToAgentSpec(definition),
    request: {
      query: 'Parent request',
      promptKey: 'default',
      model_id: parentModelId,
      reasoning_effort: 'low',
      frozenSystemPrompt: 'Frozen parent',
      modelPurposeSnapshot: { embeddingModelId: 'embed-original', pdfOcrModelId: 'ocr-original', imageVisionModelId: 'vision-original', graphExtractionModelId: 'graph-original' },
      ...(imageGenerationModelId ? { imageGenerationModelId } : {}),
      ...(projectId ? { project_metadata: { id: projectId, name: 'Synthetic child inputs' } } : {}),
    },
    historyEventIds: [],
    incomingEventIds: [],
    runContext: { runId: parentRunId, traceId: 'child-reasoning-trace', tags: {} },
    toolContextPatch: {},
    executorLocal: {},
    commandPermission,
    compatibility: captureRuntimeCompatibility('default', parentModelId),
  });
  const admission = fixture.runtime.runAdmissionCommit;
  if (!admission) throw new Error('Missing durable admission');
  const eventBus = new execution.EventBus(
    new execution.EventSequencer(conversationId).getExecutionId()
  );
  try {
    await fixture.runtime.supervisor.registerRun({
      runId: parentRunId,
      conversationId,
      agentSpec: descriptor.agentSpec,
      request: descriptor.request,
      eventBus,
      eventStore: fixture.runtime.eventStore,
      costCollector: fixture.runtime.costCollector,
      admissionCommit: record =>
        admission.start({
          record,
          descriptor,
          incoming: { events: [], assetCommitsByEventId: new Map() },
        }),
    });
  } finally {
    eventBus.close();
  }
}

function invoker(fixture: Fixture, options: {
  fixed?: boolean;
  promptKey?: string;
  requestAdmission?: AgentDefinition['requestAdmission'];
  commandPermissionCap?: AgentConfiguration['commandPermissionCap'];
  observeContext?: (context: unknown) => void;
} = {}) {
  const definition = findRegisteredAgentDefinitionByPromptKey(options.promptKey ?? 'research_author_v1');
  if (!definition) throw new Error('Missing registered child definition');
  const childDefinition: AgentDefinition = {
    ...definition,
    ...(options.requestAdmission ? { requestAdmission: options.requestAdmission } : {}),
    config: {
      ...definition.config,
      availableTools: [],
      modelPolicy: options.fixed ? { kind: 'fixed', modelId: fixedModelId } : { kind: 'inherit_parent' },
      ...(options.commandPermissionCap
        ? { commandPermissionCap: options.commandPermissionCap }
        : {}),
    },
  };
  return createRegisteredChildRunInvoker({
    runtime: fixture.runtime,
    telemetryPort: telemetry.noopTelemetry,
    commandRuntime: { kind: 'disabled' },
    agentResolver: {
      resolveByPromptKey: () => ({
        agentDefinition: childDefinition,
        agentConfig: toChildRunAgentConfig(childDefinition),
      }),
    },
    childRunInvoker: {
      invoke(config) {
        options.observeContext?.(config.parentToolContext);
        return createLinnyaChildRunInvoker({
          telemetryPort: telemetry.noopTelemetry,
          auditPort: fixture.runtime.auditPort,
          llmCaller: fixture.ai.getLlmCaller(),
        }).invoke(config);
      },
    },
  });
}
function request(promptKey = 'research_author_v1') {
  return {
    promptKey,
    userMessage: 'Explain the supplied evidence.',
    parentToolContext: {
      conversationId,
      runId: parentRunId,
      parentToolCallId: ToolCallIdSchema.parse('parent-reasoning-tool'),
      modelId: parentModelId,
      conversationView: { getWorkingHistoryEvents: () => [], getPersistedHistoryEvents: () => [] },
    },
    tracePolicy: { subrunId },
  };
}

describe('durable child reasoning inheritance', () => {
  it.each([false, true])('固定异模型=%s：实际 LLM 请求区分父 low 与模型默认 high', async fixed => {
    const fixture = await open([{ contentChunks: ['Evidence explained.'] }]);
    await seedParent(fixture);
    await expect(invoker(fixture, { fixed }).invoke(request())).resolves.toMatchObject({
      success: true,
    });
    const descriptor = await fixture.runtime.runDescriptors?.load(childRunId);
    expect(descriptor?.request.reasoning_effort).toBe(fixed ? undefined : 'low');
    expect(descriptor?.request.modelPurposeSnapshot?.embeddingModelId).toBe('embed-original');
    expect(fixture.ai.getCalls()).toHaveLength(1);
    expect(fixture.ai.getCalls()[0]).toMatchObject({
      modelId: fixed ? fixedModelId : parentModelId,
      options: { reasoning_effort: fixed ? 'high' : 'low' },
    });
    fixture.ai.assertAllTurnsConsumed();
  });

  it('子运行沿用父运行冻结的图片生成模型绑定', async () => {
    const fixture = await open([{ contentChunks: ['Image model inherited.'] }]);
    await seedParent(fixture, undefined, undefined, 'parent-image-model');
    await expect(invoker(fixture).invoke(request())).resolves.toMatchObject({ success: true });
    const descriptor = await fixture.runtime.runDescriptors?.load(childRunId);
    expect(descriptor?.request.imageGenerationModelId).toBe('parent-image-model');
    fixture.ai.assertAllTurnsConsumed();
  });

  it('未设上限的子 Agent 沿用父级冻结档位', async () => {
    const fixture = await open([{ contentChunks: ['Child inherited permission.'] }]);
    const parentPermission = parentCommandPermission('full_access');
    await seedParent(fixture, undefined, parentPermission);
    let observed: unknown;
    await expect(invoker(fixture, {
      observeContext: context => {
        observed = (context as { commandRunPermission?: unknown }).commandRunPermission;
      },
    }).invoke(request())).resolves.toMatchObject({ success: true });
    const descriptor = await fixture.runtime.runDescriptors?.load(childRunId);
    expect(descriptor?.commandPermission).toEqual(parentPermission);
    expect(observed).toEqual(parentPermission);
    fixture.ai.assertAllTurnsConsumed();
  });

  it('子 Agent 设上限时只降子运行档位并冻结，source 保持父级基础来源', async () => {
    const fixture = await open([{ contentChunks: ['Child capped permission.'] }]);
    await seedParent(fixture, undefined, parentCommandPermission('full_access'));
    let observed: unknown;
    await expect(invoker(fixture, {
      commandPermissionCap: 'read_only',
      observeContext: context => {
        observed = (context as { commandRunPermission?: unknown }).commandRunPermission;
      },
    }).invoke(request())).resolves.toMatchObject({ success: true });
    const descriptor = await fixture.runtime.runDescriptors?.load(childRunId);
    expect(descriptor?.commandPermission).toMatchObject({
      status: 'available',
      snapshot: { permission_level: 'read_only', source: 'conversation_setting' },
    });
    expect(observed).toEqual(descriptor?.commandPermission);
    fixture.ai.assertAllTurnsConsumed();
  });

  it('真实 child 推理中断、SQLite 重开后仍用原 low，调用方的新父偏好不改旧请求', async () => {
    const first = await open([{ throwAfterEvents: new Error('Synthetic inference interruption') }]);
    await seedParent(first);
    await expect(invoker(first).invoke(request())).rejects.toMatchObject({
      code: 'RUN_RECOVERY_BLOCKED',
    });
    expect(fixtureEffort(first)).toBe('low');
    expect(await first.runtime.runDescriptors?.hasCommittedCheckpoint(childRunId)).toBe(true);
    expect(await first.runtime.supervisor.peek(childRunId)).toMatchObject({ status: 'paused' });
    await new Promise(resolve => setTimeout(resolve, 0));
    first.close();
    closers.pop();
    resetAgentRuntimeSingletonsForTest();

    const resumed = await open([{ contentChunks: ['Recovered with the original preference.'] }]);
    const descriptors = resumed.runtime.runDescriptors;
    if (!descriptors) throw new Error('Missing durable descriptors');
    const load = descriptors.load.bind(descriptors);
    // 原 descriptor 在生产中不可改写；在接纳读边界提供不同父偏好，验证 child 冻结输入优先。
    vi.spyOn(descriptors, 'load').mockImplementation(async runId => {
      const descriptor = await load(runId);
      return descriptor && runId === parentRunId
        ? { ...descriptor, request: { ...descriptor.request, reasoning_effort: 'high', modelPurposeSnapshot: { ...{ embeddingModelId: 'embed-original', pdfOcrModelId: 'ocr-original', imageVisionModelId: 'vision-original', graphExtractionModelId: 'graph-original' }, embeddingModelId: 'new-parent-choice' } } }
        : descriptor;
    });
    const observed: unknown[] = [];
    await expect(invoker(resumed, { observeContext: context => observed.push(context) }).invoke(request()))
      .resolves.toMatchObject({ success: true });
    expect(observed).toEqual([expect.objectContaining({
      modelPurposeSnapshot: expect.objectContaining({ embeddingModelId: 'embed-original' }),
    })]);
    expect(fixtureEffort(resumed)).toBe('low');
    expect((await descriptors.load(childRunId))?.request.reasoning_effort).toBe('low');
    expect((await descriptors.load(childRunId))?.request.modelPurposeSnapshot?.embeddingModelId).toBe('embed-original');
    expect((await resumed.runtime.supervisor.list({ parentRunId })).runs).toHaveLength(1);
    resumed.ai.assertAllTurnsConsumed();
  });
});

function fixtureEffort(fixture: Fixture) {
  expect(fixture.ai.getCalls()).toHaveLength(1);
  return fixture.ai.getCalls()[0]?.options.reasoning_effort;
}

describe('durable child request admission', () => {
  it('新 child 的模型未配置时正常拒绝，不注册暂停的 child 或发动推理', async () => {
    const fixture = await open([]);
    await seedParent(fixture);
    const outcome = invoker(fixture).invoke({
      ...request(), executionPolicy: { modelId: 'unconfigured-child-model' },
    });
    await expect(outcome).rejects.toMatchObject({
      code: 'CHILD_REQUEST_ADMISSION_REJECTED',
      cause: expect.objectContaining({ modelId: 'unconfigured-child-model' }),
    });
    expect(await fixture.runtime.supervisor.peek(childRunId)).toBeFalsy();
    expect(await fixture.runtime.runDescriptors?.load(childRunId)).toBeNull();
    expect(fixture.ai.getCalls()).toHaveLength(0);
  });

  // 这里只用正式研究定义检验接纳与冻结，不注册新的公开研究子类型，也不冒充完整文章链。
  it('有项目的研究 child 首次接纳 scope，再把同一范围交给实际 LLM', async () => {
    const fixture = await open([{ contentChunks: ['Controlled research result.'] }]);
    const projectId = createProjectLifecycle(fixture.db).create({ name: 'Synthetic child inputs' });
    await seedParent(fixture, projectId);
    await expect(invoker(fixture, { promptKey: 'research_v1' }).invoke(request('research_v1')))
      .resolves.toMatchObject({ success: true });

    const descriptor = await fixture.runtime.runDescriptors?.load(childRunId);
    expect(descriptor?.request).toMatchObject({
      project_metadata: { id: projectId },
      researchScope: {
        question: 'Explain the supplied evidence.',
        task_type: 'open',
        materials: [],
      },
    });
    const system = fixture.ai.getCalls()[0]?.messages.find(message => message.role === 'system');
    expect(system?.content).toEqual(expect.stringContaining('"task_type": "open"'));
    expect(system?.content).toEqual(expect.stringContaining('Explain the supplied evidence.'));
    fixture.ai.assertAllTurnsConsumed();
  });

  it('缺项目的研究 child 在启动和付费推理之前明确拒绝', async () => {
    const fixture = await open([]);
    await seedParent(fixture);
    const outcome = invoker(fixture, { promptKey: 'research_v1' }).invoke(request('research_v1'));
    await expect(outcome).rejects.toMatchObject({
      code: 'CHILD_REQUEST_ADMISSION_REJECTED',
      cause: expect.objectContaining({ code: 'RESEARCH_PROJECT_REQUIRED' }),
    });
    await expect(outcome).rejects.not.toBeInstanceOf(graph.RunRecoveryBlockedError);
    expect(await fixture.runtime.supervisor.peek(childRunId)).toBeFalsy();
    expect(await fixture.runtime.runDescriptors?.load(childRunId)).toBeNull();
    expect(fixture.ai.getCalls()).toHaveLength(0);
  });

  it('缺少持久父输入时，不允许跳过角色接纳降级启动 child', async () => {
    const fixture = await open([]);
    await expect(invoker(fixture, { promptKey: 'research_v1' }).invoke(request('research_v1')))
      .rejects.toThrow('Child request admission requires durable parent inputs');
    expect(await fixture.runtime.supervisor.peek(childRunId)).toBeFalsy();
    expect(fixture.ai.getCalls()).toHaveLength(0);
  });

  it('研究 child 中断并重开 SQLite：保留原范围、不重新接纳；完成后重取结果不再次推理', async () => {
    const definition = findRegisteredAgentDefinitionByPromptKey('research_v1');
    const admit = definition?.requestAdmission;
    if (!admit) throw new Error('Missing research admission');
    const admission = vi.fn(admit);
    const first = await open([{ throwAfterEvents: new Error('Synthetic research interruption') }]);
    const projectId = createProjectLifecycle(first.db).create({ name: 'Synthetic child inputs' });
    await seedParent(first, projectId);
    await expect(invoker(first, { promptKey: 'research_v1', requestAdmission: admission })
      .invoke(request('research_v1'))).rejects.toMatchObject({ code: 'RUN_RECOVERY_BLOCKED' });
    expect(admission).toHaveBeenCalledTimes(1);
    const original = await first.runtime.runDescriptors?.load(childRunId);
    expect(original?.request.researchScope?.task_type).toBe('open');
    expect(await first.runtime.supervisor.peek(childRunId)).toMatchObject({ status: 'paused' });
    await new Promise(resolve => setTimeout(resolve, 0));
    first.close();
    closers.pop();
    resetAgentRuntimeSingletonsForTest();

    const resumed = await open([{ contentChunks: ['Recovered controlled research result.'] }]);
    // 配置内容不变，只让首次接纳函数拒绝，证明恢复不偷偷重走该入口。
    const noReadmission = vi.fn((): never => { throw new Error('Unexpected readmission'); });
    const invoke = invoker(resumed, { promptKey: 'research_v1', requestAdmission: noReadmission });
    await expect(invoke.invoke(request('research_v1'))).resolves.toMatchObject({ success: true });
    expect(noReadmission).not.toHaveBeenCalled();
    expect((await resumed.runtime.runDescriptors?.load(childRunId))?.request).toEqual(original?.request);
    expect(resumed.ai.getCalls()).toHaveLength(1);
    await expect(invoke.invoke(request('research_v1'))).resolves.toMatchObject({ success: true });
    expect(resumed.ai.getCalls()).toHaveLength(1);
    expect((await resumed.runtime.supervisor.list({ parentRunId })).runs).toHaveLength(1);
    resumed.ai.assertAllTurnsConsumed();
  });
});
