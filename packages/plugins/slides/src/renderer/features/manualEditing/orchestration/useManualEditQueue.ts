import { logSlidesVerbose, warnSlides } from '../../../shared/diagnosticLogging';
import { readFailureDetail } from '../../../shared/failureDetail';
import { onScopeDispose, watch } from 'vue';
import type { ManualEditIntent } from '../definitions/manualEditingTypes';
import type { ManualEditQueueEntry, ManualEditSettlement, ManualEditSubmissionPort } from '../definitions/manualEditQueue';
import type { ManualEditQueuePorts } from '../definitions/manualEditQueuePorts';
import { appendManualEditQueueEntry } from '../functions/appendManualEditQueueEntry';
import { canAdmitManualEdit, isManualEditSnapshotReady } from '../functions/manualEditQueueReadiness';
import { describeManualEditQueueFailure, readManualEditErrorMessage, readStaticSlideListNotice } from '../functions/manualEditOutcomeMessage';
import { useSlidesManualSubmissionStore } from '../store/slidesManualSubmissionStore';
import { submitManualEdit } from './submitManualEdit';

/** 页面提供存储/IPC 端口；队列负责串行精确版本写入，绝不拥有焦点或输入会话。 */
export function useManualEditQueue(ports: ManualEditQueuePorts): ManualEditSubmissionPort {
  const store = useSlidesManualSubmissionStore();
  const receipts = new Map<string, (result: ManualEditSettlement) => void>();
  let epoch = 0;
  let processing = false;

  function settle(entry: ManualEditQueueEntry, result: ManualEditSettlement): void {
    ports.trace?.recordQueueSettled(entry.clientOperationIds);
    logSlidesVerbose('ManualEditQueue', 'settled', { clientOperationIds: entry.clientOperationIds, status: result.status });
    for (const id of entry.clientOperationIds) {
      receipts.get(id)?.(result);
      receipts.delete(id);
    }
  }

  function fail(entry: ManualEditQueueEntry, commandId: string, message: string): void {
    const summary = describeManualEditQueueFailure(message, entry, store.queue, ports.message);
    settle(entry, { status: 'failed', commandId, message });
    // 后续操作基于失败的预览，不能静默继续写。逐个通知调用方保留可恢复草稿。
    for (const waiting of store.queue) {
      settle(waiting, { status: 'blocked', dependencyCommandId: commandId, message });
    }
    store.setQueue([]);
    store.setSubmission({ phase: 'idle' });
    store.setError(summary);
  }

  async function refreshPresentation(): Promise<void> {
    const state = store.submission;
    const documentId = ports.readSnapshot().documentId;
    if (state.phase !== 'awaiting_frame' || !documentId) return;
    const requestEpoch = epoch;
    try {
      await ports.refreshDocument(documentId, state.revision);
      if (requestEpoch !== epoch) return;
      ports.trace?.recordRefreshCompleted(state.commandId);
      if (store.submission.phase === 'awaiting_frame' && store.submission.commandId === state.commandId) {
        store.setError(null);
      }
    } catch {
      if (requestEpoch === epoch && store.submission.phase === 'awaiting_frame'
        && store.submission.commandId === state.commandId) {
        // 写入已经成功；刷新失败绝不能被报告成保存失败，更不能重放同一次修改。
        store.setError(ports.message('slides.manualEditing.error.presentationRefreshFailed'));
      }
    }
  }

  async function processQueue(): Promise<void> {
    const state = store.submission;
    const presentedRevision = ports.readPresentedRevision();
    if (state.phase === 'awaiting_frame' && presentedRevision !== null
      && presentedRevision >= state.revision) {
      settle(state.entry, { status: 'presented', commandId: state.commandId, revision: state.revision,
        ...(state.focus ? { focus: state.focus } : {}) });
      store.setSubmission({ phase: 'idle' });
      store.setError(null);
    }
    if (store.submission.phase === 'awaiting_frame' && ports.readSnapshot().presentationError) {
      store.setError(ports.message('slides.manualEditing.error.presentationRefreshFailed'));
      return;
    }
    if (processing || store.submission.phase !== 'idle') return;
    const snapshot = ports.readSnapshot();
    if (!isManualEditSnapshotReady(snapshot) || !snapshot.documentId) return;
    const [entry, ...remaining] = store.queue;
    if (!entry) return;
    const commandId = entry.clientOperationIds[0];
    const requestEpoch = epoch;
    processing = true;
    store.setQueue(remaining);
    store.setSubmission({ phase: 'submitting', entry, commandId });
    logSlidesVerbose('ManualEditQueue', 'dispatch', { documentId: snapshot.documentId, commandId, clientOperationIds: entry.clientOperationIds });
    let finishPresentation = ports.preparePresentation?.(entry.intent.operation, snapshot);
    function finish(revision: number | null): void {
      finishPresentation?.(revision);
      finishPresentation = undefined;
    }
    try {
      const result = await submitManualEdit({ ...snapshot, documentId: snapshot.documentId, operation: entry.intent.operation }, {
        createCommandId: () => commandId, submit: ports.submit, trace: ports.trace,
      });
      if (requestEpoch !== epoch) return;
      if (result.status === 'committed') {
        store.setHistory(result.history);
        store.setSubmission({ phase: 'awaiting_frame', entry, commandId, revision: result.revision,
          ...(result.focus ? { focus: result.focus } : {}) });
        finish(result.revision);
        await refreshPresentation();
      } else {
        finish(null);
        const notice = readStaticSlideListNotice(result, entry.intent, ports.message);
        // 静态校验在写入前拒绝动作，撤回预览即可。若连带阻断后续修改，仍要保留保存保护。
        if (notice && store.queue.length === 0) {
          settle(entry, { status: 'failed', commandId, message: notice });
          store.setSubmission({ phase: 'idle' });
          store.setNotice(notice);
          return;
        }
        fail(entry, commandId, notice ?? readManualEditErrorMessage(result, ports.message)
          ?? ports.message('slides.manualEditing.error.saveFailed'));
        if (result.status === 'conflict') {
          try { await ports.refreshDocument(snapshot.documentId); } catch {
            // 保留原冲突说明；不能把刷新失败再次当成一次命令失败清掉后来输入。
            if (requestEpoch === epoch) store.setError(ports.message('slides.manualEditing.error.snapshotUnavailable'));
          }
        }
      }
    } catch (error) {
      if (requestEpoch === epoch) {
        // 提交通道本身出错（不是后台给出的结果）：优先显示后台稳定说明键，否则给通用说明，原文只进诊断日志。
        warnSlides('ManualEditQueue', 'submit failed', { commandId, detail: readFailureDetail(error) });
        fail(
          entry,
          commandId,
          ports.resolveBackendFailureMessage?.(error)
            ?? ports.message('slides.manualEditing.error.saveFailed'),
        );
      }
    } finally {
      finish(null);
      if (requestEpoch === epoch) {
        processing = false;
        void processQueue();
      }
    }
  }

  function enqueue(intent: ManualEditIntent) {
    const clientOperationId = ports.createCommandId();
    if (!canAdmitManualEdit(ports.readSnapshot())) {
      const message = ports.message('slides.manualEditing.error.snapshotUnavailable');
      store.setError(message);
      return { clientOperationId, settled: Promise.resolve<ManualEditSettlement>({
        status: 'failed', commandId: clientOperationId, message,
      }) };
    }
    ports.trace?.recordQueued(clientOperationId);
    const settled = new Promise<ManualEditSettlement>(resolve => receipts.set(clientOperationId, resolve));
    store.setQueue(appendManualEditQueueEntry(store.queue, { intent, clientOperationIds: [clientOperationId] }));
    // 后续输入不能抹掉“已保存但未刷新”的恢复入口；上一次操作提示随新动作失效。
    if (store.submission.phase !== 'awaiting_frame') store.setError(null);
    store.setNotice(null);
    void processQueue();
    return { clientOperationId, settled };
  }

  function flush(): Promise<void> {
    const requestEpoch = epoch;
    // 调用时已没有待写修改：之前的失败已经撤回预览并显示过原因，没有东西可以再落盘。
    // 若仍用旧失败拒绝，构建持续失败（例如受管图片缺失）时文稿永远无法切走；
    // 失败后保留的文字草稿由文稿保存参与者单独拦截。
    if (store.queue.length === 0 && store.submission.phase !== 'submitting') return Promise.resolve();
    return new Promise<void>((resolve, reject) => {
      const inspect = (): boolean => {
        if (requestEpoch !== epoch) {
          reject(new Error(ports.message('slides.manualEditing.error.snapshotUnavailable')));
        } else if (store.queue.length === 0 && store.submission.phase === 'awaiting_frame') {
          // 最后一条 committed 已落盘，资源加载或画面刷新失败不改变这个事实。
          resolve();
        } else if (store.errorMessage) {
          reject(new Error(store.errorMessage));
        } else if (store.queue.length === 0 && store.submission.phase !== 'submitting') {
          resolve();
        } else return false;
        return true;
      };
      if (inspect()) return;
      const stop = watch(() => [store.queue, store.submission, store.errorMessage], () => {
        if (inspect()) stop();
      });
    });
  }

  function reset(): void {
    epoch += 1;
    processing = false;
    for (const resolve of receipts.values()) resolve({ status: 'cancelled' });
    receipts.clear();
    ports.trace?.clear();
    store.$reset();
  }

  watch(() => ports.readSnapshot().documentId, reset, { flush: 'sync', immediate: true });
  watch(() => [ports.readSnapshot(), ports.readPresentedRevision(), store.submission, store.queue], () => { void processQueue(); });
  onScopeDispose(reset);
  return { enqueue, refreshPresentation, flush };
}
