// @vitest-environment jsdom
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Schema } from 'prosemirror-model';
import { EditorState, type Transaction } from 'prosemirror-state';
import type { ScriptedInferenceScript, ScriptedLlmTurn } from '@linnlabs/linnkit/testkit';
import { useTableFillWorkflow } from '@/app/workflows/table-fill';
import { createConversationSubrunInvocationPort } from '@/app/workflows/conversation-subruns';
import { installBuiltinRendererPluginPorts } from '@/app/plugins/builtin/installBuiltinRendererPluginPorts';
import { requireRendererAiInvocationPort } from '@plugin/renderer/aiInvocationPort';
import { cancelAssistantActivity } from '@/domains/conversation/services/orchestration/cancelAssistantActivity';
import { useInteractiveRunStore } from '@/domains/conversation/features/interactive-run/store/interactiveRunStore';
import { useConversationState } from '@/domains/conversation/store/conversationState';
import { useTableAiModeStore } from '@/domains/editor/features/table-ai-mode';
import { resetAgentRuntimeSingletonsForTest } from 'src/electron-main/services/agentRuntimeSingletons';
import { SubrunBatchTool } from 'src/tools/agent_control/subrun/batch';
import { WriteToTableTool } from 'src/domains/markdown/tools';
import {
  clearPluginRuntimeStateForTests,
  setPluginRuntimeStateForTests,
} from '../../../plugin-registry/pluginRuntimeState';
import { installRecoveryModelFixture } from '../__test-helpers__/createDurableFlowHarness';
import { heldTurn, startConversationHttpHost } from '../__test-helpers__/conversationHttpHost';

let host: Awaited<ReturnType<typeof startConversationHttpHost>>;
let editor: ReturnType<typeof tableEditor>;
/** 请求已到后台，但响应还没交给前端：运行编号未送达的那段时间。 */
let responseGate: Promise<void> | undefined;
const requests = new Set<Promise<unknown>>();

vi.mock('@/shared/services/aiService/common', () => ({
  getApiBaseUrl: async () => host.baseUrl,
  apiFetch: (...args: Parameters<typeof fetch>) => {
    const gate = String(args[0]).endsWith('/next') ? responseGate : undefined;
    const request = fetch(...args).then(async response => {
      await gate;
      args[1]?.signal?.throwIfAborted();
      return response;
    });
    requests.add(request);
    return request;
  },
}));
vi.mock('@/app/navigation', () => ({
  useNavigationScope: () => ({
    currentScope: { kind: 'project', projectId: 'project-1' },
    currentProjectId: 'project-1',
    rememberLastActiveConversation: vi.fn(),
    materializeCurrentDraft: vi.fn(),
  }),
}));
vi.mock('@/shared/stores/ui', () => ({ useUIStore: () => ({ getEditor: () => editor }) }));
vi.mock('@/app/plugins/registry', async importOriginal => ({
  ...await importOriginal<typeof import('@/app/plugins/registry')>(),
  requireActiveConversationSubrunWorker: () => ({ id: 'worker', promptKey: 'table_ai_fill' }),
}));
vi.mock('@/domains/conversation/history', () => ({ ensureHistoryWindowTailForBottom: async () => undefined }));
vi.mock('@/domains/conversation/services/orchestration/helpers/requestSaveBeforeAssistantInvoke', () => ({
  requestSaveBeforeAssistantInvoke: async () => undefined,
}));
vi.mock('@app/model-inference', () => ({ determineModelId: () => 'scripted-test-model' }));
vi.mock('@/domains/conversation/services/orchestration/orchestrateCommittedConversationTitle', () => ({
  orchestrateCommittedConversationTitle: vi.fn(),
}));

const schema = new Schema({
  nodes: {
    doc: { content: 'rootBlock+' },
    text: { group: 'inline' },
    rootBlock: { attrs: { id: { default: null } }, content: 'table' },
    table: { content: 'tableRow+', tableRole: 'table' },
    tableRow: { content: 'tableCell+', tableRole: 'row' },
    tableCell: {
      content: 'tableCellContentBlock',
      tableRole: 'cell',
      attrs: { colspan: { default: 1 }, rowspan: { default: 1 }, colwidth: { default: null } },
    },
    tableCellContentBlock: { content: 'text*' },
  },
});

/** 两行两列：左列是资料，右列由 AI 填写。 */
function tableEditor() {
  const cell = (text: string) => schema.node('tableCell', null, [
    schema.node('tableCellContentBlock', null, text ? [schema.text(text)] : []),
  ]);
  const documentWith = (id: string) => schema.node('doc', null, [
    schema.node('rootBlock', { id }, [schema.node('table', null, [
      schema.node('tableRow', null, [cell('甲'), cell('')]),
      schema.node('tableRow', null, [cell('乙'), cell('')]),
    ])]),
  ]);
  let state = EditorState.create({ schema, doc: documentWith('table') });
  let destroyed = false;
  return {
    get state() { return state; },
    get isDestroyed() { return destroyed; },
    // 与 Tiptap 一致：编辑器销毁后派发静默无效。
    view: { editable: true, dispatch: (transaction: Transaction) => { if (!destroyed) state = state.apply(transaction); } },
    filled(): string[] {
      const values: string[] = [];
      state.doc.descendants(node => {
        if (node.type.name === 'tableRow') values.push(node.child(1).textContent);
      });
      return values;
    },
    /** 关闭或切换文档时，产品会销毁这篇文档的编辑器。 */
    destroy() { destroyed = true; },
    /** 原表格被删掉，同一位置换成了另一张表。 */
    replaceTable() { state = EditorState.create({ schema, doc: documentWith('another-table') }); },
  };
}

/** 并行子任务同时请求模型，按真实到达顺序逐个给出回合。 */
function inOrder(...turns: ScriptedLlmTurn[]): ScriptedInferenceScript {
  return () => {
    const turn = turns.shift();
    if (!turn) throw new Error('取消之后仍在请求模型');
    return turn;
  };
}

const writeCell = (content: string): ScriptedLlmTurn => ({
  toolCalls: [{ name: 'write_to_table', arguments: { content, mode: 'replace' } }],
});

async function startHost(script: ScriptedInferenceScript): Promise<void> {
  host = await startConversationHttpHost(script, [new SubrunBatchTool(), new WriteToTableTool()]);
}

function openConversation(id: string): void {
  const state = useConversationState();
  if (!state.conversations.some(conversation => conversation.id === id)) {
    state.conversations.push({
      id, title: id, titleOrigin: 'explicit', messages: [], createdAt: 1, updatedAt: 1, selectedAgentId: null,
    });
  }
  state.activeConversationId = id;
}

function enterTableMode(): void {
  useTableAiModeStore().startSession({
    sessionId: `table-mode-${Math.random()}`,
    table: { editorId: 'main', rootBlockId: 'table', lastKnownPos: 1 },
    context: {
      columnRefs: [], selectionRange: 'A1:A2', outputColumnRange: 'B1:B2', activeColumnRefs: {},
      outputRect: { top: 0, bottom: 2, left: 1, right: 2 }, outputColumnAdded: false,
    },
  });
}

/** 与界面一样只关心这次提交什么时候结束，取消和失败都算结束。 */
const settled = (run: Promise<unknown>): Promise<string> => run.then(
  () => 'completed', (error: unknown) => (error instanceof Error ? error.name : 'unknown'),
);

beforeEach(() => {
  setPluginRuntimeStateForTests({ installedPluginIds: ['platform'], enabledPluginIds: ['platform'] });
  installRecoveryModelFixture();
  setActivePinia(createPinia());
  editor = tableEditor();
  responseGate = undefined;
});

afterEach(async () => {
  // 取消响应和按 50ms 合批的消息投影可能晚于断言；留到下一条用例会把 Pinia 的当前实例切回这一条的。
  await Promise.allSettled(requests);
  requests.clear();
  useConversationState().conversations.splice(0);
  await host.close();
  resetAgentRuntimeSingletonsForTest();
  clearPluginRuntimeStateForTests();
  vi.restoreAllMocks();
});

/** 停住“请求已到后台、编号还没回到前端”的那段时间；返回放行函数。 */
function holdRunIdentity(): () => void {
  let open!: () => void;
  responseGate = new Promise(resolve => { open = resolve; });
  return () => { responseGate = undefined; open(); };
}

const rootRunsOf = (conversationId: string) => vi.waitFor(async () => {
  const runs = await host.rootRuns(conversationId);
  expect(runs).not.toContain('running');
  return runs;
});

describe('表格 AI 填写的取消（真实 HTTP、Flow 与 SQLite，只替换上游模型）', () => {
  /** 第一行写完、第二行还在等模型时，把控制权交回测试。 */
  async function fillHalfway(later: ScriptedLlmTurn[] = [
    writeCell('重填一'), writeCell('重填二'), { contentChunks: ['已重新填写'] },
  ]) {
    const second = heldTurn(writeCell('第二行'));
    await startHost(inOrder(writeCell('第一行'), second.turn, ...later));
    openConversation('conversation-a');
    enterTableMode();
    const workflow = useTableFillWorkflow();
    const run = settled(workflow.submit('补全'));
    await second.entered;
    await vi.waitFor(() => expect(editor.filled().filter(Boolean)).toHaveLength(1));
    return { second, workflow, run, halfway: editor.filled() };
  }

  it('填到一半退出：后台运行变成已取消，已写的格子保留，之后不再请求模型，再填一次正常完成', async () => {
    const { second, workflow, run, halfway } = await fillHalfway();

    await workflow.deactivate();
    expect(await run).toBe('AbortError');
    expect(await rootRunsOf('conversation-a')).toEqual(['cancelled']);
    second.release();

    expect(second.isAborted()).toBe(true);
    expect(host.fixture.ai.getCalls()).toHaveLength(2);
    expect(editor.filled()).toEqual(halfway);
    expect(await host.savedAnswers('conversation-a')).toEqual([]);

    enterTableMode();
    expect(await settled(workflow.submit('再补一次'))).toBe('completed');
    expect(await host.rootRuns('conversation-a')).toEqual(['cancelled', 'completed']);
    expect(await host.savedAnswers('conversation-a')).toEqual(['已重新填写']);
    expect(editor.filled().every(Boolean)).toBe(true);
  });

  it('退出后不等后台收口就对同一张表再填：旧的先停下，新的一次不被拒绝', async () => {
    const { workflow, run } = await fillHalfway();

    await workflow.deactivate();
    enterTableMode();
    expect(await settled(workflow.submit('再补一次'))).toBe('completed');

    expect(await run).toBe('AbortError');
    expect(await host.rootRuns('conversation-a')).toEqual(['cancelled', 'completed']);
    expect(host.cancelledRunIds).toHaveLength(1);
    expect(editor.filled().every(Boolean)).toBe(true);
  });

  it('运行编号还没到就退出：表格和输入框立即放开，编号一到后台就停下，结果不写表格', async () => {
    const first = heldTurn(writeCell('第一行'));
    const second = heldTurn(writeCell('第二行'));
    await startHost(inOrder(first.turn, second.turn));
    openConversation('conversation-a');
    enterTableMode();
    const workflow = useTableFillWorkflow();
    const deliverIdentity = holdRunIdentity();
    const run = settled(workflow.submit('补全'));
    await second.entered;

    await workflow.deactivate();
    expect(await run).toBe('AbortError');
    expect(host.cancelledRunIds).toEqual([]);
    deliverIdentity();

    expect(await rootRunsOf('conversation-a')).toEqual(['cancelled']);
    expect(editor.filled()).toEqual(['', '']);
    expect(await host.savedAnswers('conversation-a')).toEqual([]);
  });

  it('只从对话一侧停止：填写按取消结束，仍留在表格模式且不提示失败', async () => {
    const { run, halfway } = await fillHalfway();

    cancelAssistantActivity();

    expect(await run).toBe('AbortError');
    expect(await rootRunsOf('conversation-a')).toEqual(['cancelled']);
    expect(editor.filled()).toEqual(halfway);
    expect(useTableAiModeStore().isActive).toBe(true);
    expect(useTableAiModeStore().session?.execution).toMatchObject({ isLoading: false, error: null });
  });

  it('输入区停止与表格退出同时发生时只向后台取消一次', async () => {
    const { workflow, run, halfway } = await fillHalfway();

    cancelAssistantActivity();
    await workflow.deactivate();
    await run;

    expect(await rootRunsOf('conversation-a')).toEqual(['cancelled']);
    expect(host.cancelledRunIds).toHaveLength(1);
    expect(editor.filled()).toEqual(halfway);
  });

  it('后台取消失败：表格不再被写入，对话恢复为运行中并提示失败，再填一次会先停下它', async () => {
    const { workflow, run, halfway } = await fillHalfway();

    host.failCancellation(true);
    await workflow.deactivate();
    expect(await run).toBe('AbortError');
    await vi.waitFor(() => expect(useInteractiveRunStore().snapshotFor('conversation-a')).toMatchObject({
      status: 'running', error: expect.any(String),
    }));
    expect(await host.rootRuns('conversation-a')).toEqual(['running']);
    expect(editor.filled()).toEqual(halfway);

    enterTableMode();
    expect(await settled(workflow.submit('后台仍不可达时再填'))).toBe('Error');
    expect(await host.rootRuns('conversation-a')).toEqual(['running']);

    host.failCancellation(false);
    expect(await settled(workflow.submit('再补一次'))).toBe('completed');
    expect(await host.rootRuns('conversation-a')).toEqual(['cancelled', 'completed']);
  });

  it('后台取消失败后旧结果才到：不写进表格', async () => {
    const { second, workflow, run, halfway } = await fillHalfway();
    host.failCancellation(true);
    await workflow.deactivate();
    await run;
    await vi.waitFor(() => expect(host.cancelledRunIds).toHaveLength(1));

    second.release();
    expect(await rootRunsOf('conversation-a')).toEqual(['completed']);
    expect(editor.filled()).toEqual(halfway);
  });

  it('切到别的对话后退出：停下的是发起填写的那个对话', async () => {
    const { workflow, run } = await fillHalfway();
    openConversation('conversation-b');

    await workflow.deactivate();
    await run;

    expect(await rootRunsOf('conversation-a')).toEqual(['cancelled']);
    expect(await host.rootRuns('conversation-b')).toEqual([]);
  });

  it.each([
    { name: '切换或关闭文档', leave: () => editor.destroy(), left: (halfway: string[]) => halfway },
    { name: '原表格被删、同一位置换成别的表', leave: () => editor.replaceTable(), left: () => ['', ''] },
  ])('$name 后结果无处可写：不写进别的表，后台随之停下', async ({ leave, left }) => {
    const summary = heldTurn({ contentChunks: ['已全部填写'] });
    const { second, run, halfway } = await fillHalfway([summary.turn]);
    leave();
    second.release();

    expect(await run).toBe('Error');
    expect(await rootRunsOf('conversation-a')).toEqual(['cancelled']);
    expect(editor.filled()).toEqual(left(halfway));
    expect(await host.savedAnswers('conversation-a')).toEqual([]);
    expect(useTableAiModeStore().session?.execution).toMatchObject({ isLoading: false, error: expect.any(String) });
  });

  it('对话被删除后填写随之结束，不再写表格，也不当成失败提示', async () => {
    const { second, run, halfway } = await fillHalfway();

    // 与正式删除同序：Host 先停下该对话的全部运行，前端再丢弃本地状态。
    const { run: active } = await host.fixture.flow.getActiveForegroundRun('conversation-a');
    if (!active) throw new Error('Expected admitted table fill run');
    await host.fixture.flow.cancelRun(active.run_id, 'conversation-a', 'conversation deleted');
    useInteractiveRunStore().forgetConversation('conversation-a');

    expect(await run).toBe('AbortError');
    expect(second.isAborted()).toBe(true);
    expect(editor.filled()).toEqual(halfway);
    expect(useTableAiModeStore().session?.execution).toMatchObject({ isLoading: false, error: null });
    expect(useInteractiveRunStore().snapshotFor('conversation-a')).toBeUndefined();
  });
});

describe('插件发起的对话子运行的取消', () => {
  const start = () => createConversationSubrunInvocationPort().start({
    pluginId: 'plugin', workerId: 'worker', prompt: '调研', activityFeature: 'research',
    subruns: [{ description: '一项', prompt: '查一项' }],
  });

  it('插件取消后，后台运行变成已取消，再次发起能正常完成', async () => {
    const held = heldTurn({ contentChunks: ['旧结果'] });
    await startHost(inOrder(held.turn, writeCell('新结果'), { contentChunks: ['新总结'] }));
    openConversation('conversation-a');
    const handle = start();
    const run = settled(handle.completion);
    await held.entered;

    // 用户已经切走时，插件取消的仍是自己发起的那一次。
    openConversation('conversation-b');
    handle.cancel();
    expect(await run).toBe('AbortError');
    expect(await rootRunsOf('conversation-a')).toEqual(['cancelled']);
    expect(held.isAborted()).toBe(true);
    expect(await host.savedAnswers('conversation-a')).toEqual([]);

    openConversation('conversation-a');
    expect(await settled(start().completion)).toBe('completed');
    expect(await host.rootRuns('conversation-a')).toEqual(['cancelled', 'completed']);
    // 已经结束的旧句柄不能停掉后来的运行。
    handle.cancel();
    expect(host.cancelledRunIds).toHaveLength(1);
  });

  it('运行编号还没到时插件取消与输入区停止同时发生，编号到达后只取消一次', async () => {
    const held = heldTurn({ contentChunks: ['旧结果'] });
    await startHost(inOrder(held.turn));
    openConversation('conversation-a');
    const deliverIdentity = holdRunIdentity();
    const handle = start();
    const run = settled(handle.completion);
    await held.entered;

    handle.cancel();
    cancelAssistantActivity();
    deliverIdentity();

    expect(await run).toBe('AbortError');
    expect(await rootRunsOf('conversation-a')).toEqual(['cancelled']);
    expect(host.cancelledRunIds).toHaveLength(1);
  });
});

describe('插件的历史隔离运行的取消', () => {
  let dispose: () => void;
  beforeEach(() => { dispose = installBuiltinRendererPluginPorts(); });
  afterEach(() => dispose());
  const start = () => requireRendererAiInvocationPort().startHistoryIsolatedRun({
    prompt: '生成文档', promptKey: 'annotation', activityFeature: 'fixture',
  });

  it('运行编号还没到就点停止，后台同样停下，再次发起能正常完成', async () => {
    const held = heldTurn({ contentChunks: ['旧结果'] });
    await startHost(inOrder(held.turn, { contentChunks: ['新结果'] }));
    openConversation('conversation-a');
    const deliverIdentity = holdRunIdentity();
    const run = settled(start());
    await held.entered;
    expect(useInteractiveRunStore().snapshotFor('conversation-a')?.runId).toBeUndefined();

    cancelAssistantActivity();
    deliverIdentity();
    expect(await rootRunsOf('conversation-a')).toEqual(['cancelled']);
    await run;

    await start();
    expect(await host.savedAnswers('conversation-a')).toEqual(['新结果']);
  });

  it('在别的对话里点停止，不会断开这次运行', async () => {
    const held = heldTurn({ contentChunks: ['结果'] });
    await startHost(inOrder(held.turn));
    openConversation('conversation-a');
    const run = settled(start());
    await held.entered;

    openConversation('conversation-b');
    cancelAssistantActivity();
    held.release();
    await run;

    expect(await host.rootRuns('conversation-a')).toEqual(['completed']);
    expect(await host.savedAnswers('conversation-a')).toEqual(['结果']);
    expect(host.cancelledRunIds).toEqual([]);
  });
});
