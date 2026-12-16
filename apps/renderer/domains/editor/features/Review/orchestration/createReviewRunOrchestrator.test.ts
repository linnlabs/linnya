// @vitest-environment jsdom
import type { Editor } from '@tiptap/core';
import { createPinia, setActivePinia } from 'pinia';
import { ref } from 'vue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GenerationStreamError } from '@app/model-inference';
import { EDITOR_MESSAGE_FALLBACKS } from '../../../definitions/editorMessageCatalog';
import { useReviewStore } from '../store/reviewStore';
import {
  createReviewRunOrchestrator,
  type ReviewRunOrchestratorDeps,
} from './createReviewRunOrchestrator';

function createDeferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function createAbortError(): DOMException {
  return new DOMException('Aborted', 'AbortError');
}

function createReviewAnnotation(id: string) {
  return {
    id,
    blockId: 'b1',
    content: `批注 ${id}`,
    author: '逻辑检查',
    state: 'confirmed',
    createdAt: '2026-01-01T00:00:00.000Z',
    meta: { source: 'review', agentId: 'logicCheck' },
  };
}

function setupHarness(initialDocId = 'doc-a') {
  const state = useReviewStore();
  state.selectAgent('logicCheck');
  state.setReviewBackground('技术方案背景');
  state.setReviewGoal('找出逻辑漏洞');

  let currentDocId: string | null = initialDocId;
  let boundSessionDocId: string | null = initialDocId;
  const annotations = ref<unknown[]>([]);
  const mergeAnnotationsFromDocumentJson = vi.fn();

  const editor = {
    isDestroyed: false,
    annotationStore: {
      annotations,
      mergeAnnotationsFromDocumentJson,
    },
  } as unknown as Editor & {
    isDestroyed: boolean;
    annotationStore: {
      annotations: typeof annotations;
      mergeAnnotationsFromDocumentJson: typeof mergeAnnotationsFromDocumentJson;
    };
  };

  let runSeq = 0;
  const requestSaveBeforeAiInvoke = vi.fn(async () => true);
  const readDocument = vi.fn(async (_documentId: string) => ({
    success: true,
    data: { versionNumber: 1, content: { type: 'doc', content: [] } },
  }));
  const refreshDocumentSession = vi.fn(async (_editor: Editor, _documentId: string) => {});
  const chunkDocument = vi.fn(async () => [
    { chunkIndex: 0, document_fragment: 'document_version: 1\n[#b1] 段落一', blocksCount: 1 },
  ]);
  const streamAgentRun = vi.fn<NonNullable<ReviewRunOrchestratorDeps['streamAgentRun']>>(
    async () => {},
  );
  const notifyError = vi.fn<(message: string) => void>();

  const orchestrator = createReviewRunOrchestrator(state, {
    getEditor: () => editor,
    getCurrentDocumentId: () => currentDocId,
    getEditorDocumentId: () => boundSessionDocId,
    requestSaveBeforeAiInvoke,
    readDocument,
    refreshDocumentSession,
    chunkDocument,
    streamAgentRun,
    notifyError,
    resolveMessage: key => EDITOR_MESSAGE_FALLBACKS[key],
    generateRunId: () => `review-run-${++runSeq}`,
  });

  return {
    state,
    editor,
    annotations,
    mergeAnnotationsFromDocumentJson,
    orchestrator,
    mocks: {
      requestSaveBeforeAiInvoke,
      readDocument,
      refreshDocumentSession,
      chunkDocument,
      streamAgentRun,
      notifyError,
    },
    setCurrentDocId(next: string | null) {
      currentDocId = next;
    },
    setBoundSessionDocId(next: string | null) {
      boundSessionDocId = next;
    },
  };
}

describe('Review 运行编排（createReviewRunOrchestrator）', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('用户主动取消（无已写批注）：中止请求、回到设置页并保留配置，不提示错误', async () => {
    const { state, orchestrator, mocks } = setupHarness();
    let capturedSignal: AbortSignal | null | undefined;
    const streamGate = createDeferred<void>();

    mocks.streamAgentRun.mockImplementation(async (_req, _callbacks, signal) => {
      capturedSignal = signal;
      signal?.addEventListener('abort', () => streamGate.reject(createAbortError()), { once: true });
      await streamGate.promise;
    });

    const running = orchestrator.startReview();
    await vi.waitFor(() => expect(mocks.streamAgentRun).toHaveBeenCalledTimes(1));
    expect(state.status).toBe('processing');

    orchestrator.cancelReview('user');
    await running;

    expect(capturedSignal?.aborted).toBe(true);
    expect(state.status).toBe('idle');
    expect(state.activeAgentIds).toEqual(['logicCheck']);
    expect(state.reviewBackground).toBe('技术方案背景');
    expect(state.reviewGoal).toBe('找出逻辑漏洞');
    expect(mocks.notifyError).not.toHaveBeenCalled();
    expect(mocks.refreshDocumentSession).toHaveBeenCalledWith(expect.anything(), 'doc-a');
  });

  it('关闭面板中止且后端已落库批注：通过文档会话刷新同步批注并进入结果页，不提示错误', async () => {
    const { state, annotations, orchestrator, mocks } = setupHarness();
    const streamGate = createDeferred<void>();

    mocks.streamAgentRun.mockImplementation(async (_req, _callbacks, signal) => {
      signal?.addEventListener('abort', () => streamGate.reject(createAbortError()), { once: true });
      await streamGate.promise;
    });
    // 模拟后端工具已在中止前把批注写入数据库，刷新文档会话后批注回到 annotationStore。
    mocks.refreshDocumentSession.mockImplementation(async () => {
      annotations.value = [createReviewAnnotation('anno-committed')];
    });

    const running = orchestrator.startReview();
    await vi.waitFor(() => expect(mocks.streamAgentRun).toHaveBeenCalledTimes(1));

    orchestrator.cancelReview('panel-close');
    await running;

    expect(mocks.refreshDocumentSession).toHaveBeenCalledTimes(1);
    expect(mocks.refreshDocumentSession).toHaveBeenCalledWith(expect.anything(), 'doc-a');
    expect(state.status).toBe('results');
    expect(mocks.notifyError).not.toHaveBeenCalled();
  });

  it('审阅失败且无已写批注：显示一条本地化错误通知并回到设置页，不进入空结果页', async () => {
    const { state, orchestrator, mocks } = setupHarness();
    mocks.streamAgentRun.mockRejectedValue(
      new GenerationStreamError('socket destroyed raw', 'transport_error'),
    );

    await orchestrator.startReview();

    expect(mocks.notifyError).toHaveBeenCalledTimes(1);
    expect(mocks.notifyError.mock.calls[0]?.[0]).toContain('连接中断');
    expect(mocks.notifyError.mock.calls[0]?.[0]).not.toContain('socket destroyed raw');
    expect(state.status).toBe('idle');
    expect(state.activeAgentIds).toEqual(['logicCheck']);
    expect(state.reviewBackground).toBe('技术方案背景');
    expect(state.reviewGoal).toBe('找出逻辑漏洞');
  });

  it('审阅失败但已有已落库批注：同步批注、显示一条原因通知并进入结果页', async () => {
    const { state, annotations, orchestrator, mocks } = setupHarness();
    mocks.chunkDocument.mockResolvedValue([
      { chunkIndex: 0, document_fragment: 'document_version: 1\n[#b1] 第一段', blocksCount: 1 },
      { chunkIndex: 1, document_fragment: 'document_version: 1\n[#b2] 第二段', blocksCount: 1 },
    ]);
    let callCount = 0;
    mocks.streamAgentRun.mockImplementation(async () => {
      callCount += 1;
      if (callCount === 1) return;
      throw new GenerationStreamError('raw 401 unauthorized', 'run_error', 'llm.provider_http_401');
    });
    mocks.readDocument
      .mockResolvedValueOnce({ success: true, data: { versionNumber: 1, content: { type: 'doc', content: [] } } })
      .mockResolvedValueOnce({ success: true, data: { versionNumber: 2, content: { type: 'doc', content: [] } } });
    mocks.refreshDocumentSession.mockImplementation(async () => {
      annotations.value = [createReviewAnnotation('anno-chunk-1')];
    });

    await orchestrator.startReview();

    expect(mocks.notifyError).toHaveBeenCalledTimes(1);
    expect(mocks.notifyError.mock.calls[0]?.[0]).toContain('拒绝访问');
    expect(mocks.notifyError.mock.calls[0]?.[0]).not.toContain('raw 401');
    expect(state.status).toBe('results');
    expect(mocks.refreshDocumentSession).toHaveBeenCalledWith(expect.anything(), 'doc-a');
  });

  it('切换文档后旧审阅才返回：立刻中止旧审阅，绝不改写新文档状态，也不向新文档合并内容', async () => {
    const { state, orchestrator, mocks, mergeAnnotationsFromDocumentJson, setCurrentDocId, setBoundSessionDocId } =
      setupHarness('doc-a');
    let capturedSignal: AbortSignal | null | undefined;
    const lateStream = createDeferred<void>();

    // 即使底层流忽略 signal、在切到 doc-b 之后才 resolve，也必须被文档身份守卫拦截。
    mocks.streamAgentRun.mockImplementation(async (_req, _callbacks, signal) => {
      capturedSignal = signal;
      await lateStream.promise;
    });

    const running = orchestrator.startReview();
    await vi.waitFor(() => expect(mocks.streamAgentRun).toHaveBeenCalledTimes(1));

    // 切到另一份 Markdown 文档 doc-b
    setBoundSessionDocId('doc-b');
    setCurrentDocId('doc-b');
    orchestrator.handleDocumentSwitch('doc-b');

    expect(capturedSignal?.aborted).toBe(true);
    expect(state.status).toBe('idle');

    // 旧审阅在切换后晚到完成（随后再测试晚到失败）
    lateStream.resolve();
    await running;

    expect(state.status).toBe('idle');
    expect(state.progress).toBe(0);
    expect(mocks.refreshDocumentSession).not.toHaveBeenCalled();
    expect(mergeAnnotationsFromDocumentJson).not.toHaveBeenCalled();
    expect(mocks.notifyError).not.toHaveBeenCalled();

    // 再验证：切到 doc-c 后旧审阅晚到抛错，同样不弹错误也不污染新文档状态
    const lateFailure = createDeferred<void>();
    mocks.streamAgentRun.mockImplementationOnce(async () => {
      await lateFailure.promise;
    });
    const running2 = orchestrator.startReview();
    await vi.waitFor(() => expect(mocks.streamAgentRun).toHaveBeenCalledTimes(2));

    setBoundSessionDocId('doc-c');
    setCurrentDocId('doc-c');
    orchestrator.handleDocumentSwitch('doc-c');

    lateFailure.reject(new GenerationStreamError('stale failure', 'transport_error'));
    await running2;

    expect(state.status).toBe('idle');
    expect(mocks.refreshDocumentSession).not.toHaveBeenCalled();
    expect(mocks.notifyError).not.toHaveBeenCalled();
  });

  it('文档切换时外壳先于 watcher 卸载面板：cancelReview(panel-close) 立即重置状态，不会卡在 processing', async () => {
    const { state, orchestrator, mocks, setCurrentDocId, setBoundSessionDocId } = setupHarness('doc-a');
    let capturedSignal: AbortSignal | null | undefined;
    const streamGate = createDeferred<void>();

    mocks.streamAgentRun.mockImplementation(async (_req, _callbacks, signal) => {
      capturedSignal = signal;
      await streamGate.promise;
    });

    const running = orchestrator.startReview();
    await vi.waitFor(() => expect(mocks.streamAgentRun).toHaveBeenCalledTimes(1));
    expect(state.status).toBe('processing');

    // 模拟 HeaderRightSection 在 fileStore.currentFilePath 变为 null（切换过渡态）时先卸载 ReviewSidebar
    setBoundSessionDocId(null);
    setCurrentDocId(null);
    orchestrator.cancelReview('panel-close');

    expect(capturedSignal?.aborted).toBe(true);
    expect(state.status).toBe('idle');

    // 随后新文档 doc-b 加载完成，旧流晚到失败，绝不污染 doc-b
    setBoundSessionDocId('doc-b');
    setCurrentDocId('doc-b');
    orchestrator.handleDocumentSwitch('doc-b');
    streamGate.reject(new GenerationStreamError('late error after unmount switch', 'transport_error'));
    await running;

    expect(state.status).toBe('idle');
    expect(mocks.refreshDocumentSession).not.toHaveBeenCalled();
    expect(mocks.notifyError).not.toHaveBeenCalled();
  });

  it('连续两次启动：第一次被中止且其晚到失败不干扰第二次运行完成', async () => {
    const { state, orchestrator, mocks } = setupHarness('doc-a');
    const firstGate = createDeferred<void>();
    const secondGate = createDeferred<void>();
    const signals: Array<AbortSignal | null | undefined> = [];

    mocks.streamAgentRun
      .mockImplementationOnce(async (_req, _callbacks, signal) => {
        signals.push(signal);
        await firstGate.promise;
      })
      .mockImplementationOnce(async (_req, _callbacks, signal) => {
        signals.push(signal);
        await secondGate.promise;
      });

    const firstRun = orchestrator.startReview();
    await vi.waitFor(() => expect(mocks.streamAgentRun).toHaveBeenCalledTimes(1));
    const firstRunId = state.currentReviewRunId;

    const secondRun = orchestrator.startReview();
    await vi.waitFor(() => expect(mocks.streamAgentRun).toHaveBeenCalledTimes(2));
    const secondRunId = state.currentReviewRunId;

    expect(firstRunId).not.toBe(secondRunId);
    expect(signals[0]?.aborted).toBe(true);
    expect(signals[1]?.aborted).toBe(false);

    // 第一次运行在第二次进行中晚到报错：不能弹出错误，也不能把第二次的状态改成 idle/failed。
    firstGate.reject(new GenerationStreamError('late first error', 'transport_error'));
    await firstRun;

    expect(state.status).toBe('processing');
    expect(state.currentReviewRunId).toBe(secondRunId);
    expect(mocks.notifyError).not.toHaveBeenCalled();

    // 第二次正常运行完成并刷新文档会话
    secondGate.resolve();
    await secondRun;

    expect(state.status).toBe('results');
    expect(state.progress).toBe(100);
    expect(mocks.refreshDocumentSession).toHaveBeenCalledTimes(1);
    expect(mocks.notifyError).not.toHaveBeenCalled();
  });
});
