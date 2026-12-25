import { errorToString } from '@linnya/foundation';
import type {
  BaseColumnOperations,
  BaseIngestBatchReceipt,
  BaseIngestColumnLockView,
  BaseIngestOperations,
  BaseIngestRuleView,
} from '@plugin/base/shared';
import { subscribeWorkspaceMutations } from '@plugin/renderer/workspaceRuntime';
import { computed, shallowRef, watch } from 'vue';
import { type GridTranslateFn, defaultGridMessageTranslate } from '../../grid';
import { formatIngestMessage } from '../definitions/ingestMessages';
import type { IngestSourceGroup } from '../definitions/ingestTypes';
import {
  projectIngestSources,
  resolveSelectedIngestSourceId,
} from '../functions/projectIngestSources';

const DEFAULT_BATCH_LIMIT = 30;

export interface UseBaseIngestPanelOptions {
  readonly containerId: () => string | undefined;
  readonly ingestPort: () => BaseIngestOperations | undefined;
  readonly columnOperations: () => BaseColumnOperations | undefined;
  readonly getLayoutRevision: () => number;
  readonly getColumnTagId: (columnId: string) => string | undefined;
  readonly onLayoutChanged?: () => Promise<void> | void;
  readonly translate?: () => GridTranslateFn;
}

/**
 * 数据接入管理面板编排层。
 * 面板关闭时不发起任何读取请求，对无来源表零额外开销；打开后按真实后端端口加载与操作。
 */
export function useBaseIngestPanel(options: UseBaseIngestPanelOptions) {
  const isOpen = shallowRef(false);
  const loading = shallowRef(false);
  const busy = shallowRef(false);
  const errorMessage = shallowRef<string | null>(null);
  const selectedSourceId = shallowRef<string | null>(null);
  const rules = shallowRef<readonly BaseIngestRuleView[]>([]);
  const columnLocks = shallowRef<readonly BaseIngestColumnLockView[]>([]);
  const batches = shallowRef<readonly BaseIngestBatchReceipt[]>([]);
  const pendingUnbindSource = shallowRef<IngestSourceGroup | null>(null);
  const pendingUnlockLock = shallowRef<BaseIngestColumnLockView | null>(null);

  let loadGeneration = 0;
  let session = 0;

  const getTranslate = (): GridTranslateFn =>
    options.translate?.() ?? defaultGridMessageTranslate;

  const sources = computed<readonly IngestSourceGroup[]>(() =>
    projectIngestSources({
      rules: rules.value,
      columnLocks: columnLocks.value,
      batches: batches.value,
    })
  );

  const selectedSource = computed<IngestSourceGroup | null>(() => {
    const targetId = resolveSelectedIngestSourceId(sources.value, selectedSourceId.value);
    if (!targetId) return null;
    return sources.value.find(source => source.sourceId === targetId) ?? null;
  });

  async function refresh(preferredSourceId?: string | null): Promise<boolean> {
    if (!isOpen.value) return false;
    const containerId = options.containerId();
    const ingest = options.ingestPort();
    if (!containerId || !ingest) {
      errorMessage.value = formatIngestMessage(getTranslate(), 'base.ingest.unavailable');
      loading.value = false;
      return false;
    }
    const requestId = ++loadGeneration;
    loading.value = true;
    errorMessage.value = null;
    try {
      const rulesReply = await ingest.listRules({ containerId, includeUnbound: true });
      if (requestId !== loadGeneration) return false;
      if (!rulesReply.ok) {
        errorMessage.value = rulesReply.message;
        return false;
      }
      rules.value = rulesReply.result.rules;
      columnLocks.value = rulesReply.result.columnLocks;
      batches.value = [];
      // 只取当前来源的最近批次，避免高频写入的来源挤掉其他来源的历史。
      const sourceId = resolveSelectedIngestSourceId(sources.value, preferredSourceId ?? selectedSourceId.value);
      selectedSourceId.value = sourceId;
      if (!sourceId) return true;
      const batchesReply = await ingest.listBatches({ containerId, sourceId, limit: DEFAULT_BATCH_LIMIT });
      if (requestId !== loadGeneration) return false;
      if (!batchesReply.ok) {
        errorMessage.value = batchesReply.message;
        return false;
      }
      batches.value = batchesReply.result.batches;
      return true;
    } catch (error) {
      if (requestId !== loadGeneration) return false;
      errorMessage.value = errorToString(error);
      return false;
    } finally {
      if (requestId === loadGeneration) loading.value = false;
    }
  }

  function open(focusSourceId?: string): void {
    isOpen.value = true;
    if (focusSourceId) {
      selectedSourceId.value = focusSourceId;
    }
    void refresh(focusSourceId ?? selectedSourceId.value);
  }

  function close(): void {
    session += 1;
    loadGeneration += 1;
    isOpen.value = false;
    rules.value = [];
    columnLocks.value = [];
    batches.value = [];
    selectedSourceId.value = null;
    loading.value = false;
    busy.value = false;
    errorMessage.value = null;
    pendingUnbindSource.value = null;
    pendingUnlockLock.value = null;
  }

  watch(options.containerId, close);
  // 命令行暂停或启用规则时，列上的来源标识和布局内容都不变。面板打开期间直接听文档更新，不等布局变化。
  watch(
    isOpen,
    (open, _, onCleanup) => {
      if (!open) return;
      onCleanup(
        subscribeWorkspaceMutations(event => {
          if (event.type !== 'workspace.document.updated' || busy.value) return;
          if (event.documentId === options.containerId()) void refresh();
        })
      );
    },
    { flush: 'sync' }
  );

  function selectSource(sourceId: string): void {
    if (busy.value || sourceId === selectedSourceId.value) return;
    // 先更新选中项，查询返回前点回原来源也算一次新的切换。
    selectedSourceId.value = sourceId;
    void refresh(sourceId);
  }

  async function runIngestMutation(
    action: (
      ingest: BaseIngestOperations,
      containerId: string
    ) => Promise<{ readonly ok: true } | { readonly ok: false; readonly message: string }>
  ): Promise<boolean> {
    const containerId = options.containerId();
    const ingest = options.ingestPort();
    if (!containerId || !ingest || busy.value) return false;
    const currentSession = session;
    busy.value = true;
    errorMessage.value = null;
    try {
      const reply = await action(ingest, containerId);
      if (session !== currentSession) return false;
      if (!reply.ok) {
        errorMessage.value = reply.message;
        return false;
      }
      await options.onLayoutChanged?.();
      if (session === currentSession) await refresh();
      return true;
    } catch (error) {
      if (session === currentSession) errorMessage.value = errorToString(error);
      return false;
    } finally {
      if (session === currentSession) busy.value = false;
    }
  }

  function enableRule(ruleId: string): Promise<boolean> {
    return runIngestMutation((ingest, containerId) =>
      ingest.enableRule({ containerId, ruleKey: ruleId })
    );
  }

  function pauseRule(ruleId: string): Promise<boolean> {
    return runIngestMutation((ingest, containerId) =>
      ingest.pauseRule({ containerId, ruleKey: ruleId })
    );
  }

  function pauseSource(sourceId: string): Promise<boolean> {
    return runIngestMutation((ingest, containerId) =>
      ingest.pauseSource({ containerId, sourceId })
    );
  }

  function requestUnbindSource(source: IngestSourceGroup): void {
    if (!source.isBound || busy.value) return;
    pendingUnbindSource.value = source;
  }

  function cancelUnbindSource(): void {
    if (busy.value) return;
    pendingUnbindSource.value = null;
  }

  async function confirmUnbindSource(): Promise<boolean> {
    const target = pendingUnbindSource.value;
    if (!target || busy.value) return false;
    const ok = await runIngestMutation((ingest, containerId) =>
      ingest.unbindSource({ containerId, sourceId: target.sourceId })
    );
    pendingUnbindSource.value = null;
    return ok;
  }

  async function applyColumnLock(
    lock: BaseIngestColumnLockView,
    nextLocked: boolean
  ): Promise<boolean> {
    const columnOps = options.columnOperations();
    if (!columnOps) return false;
    const tagId = options.getColumnTagId(lock.fieldId);
    return runIngestMutation((_ingest, containerId) =>
      columnOps.apply({
        kind: 'ingestLock',
        containerId,
        columnId: lock.fieldId,
        ...(tagId ? { tagId } : {}),
        locked: nextLocked,
        expectedLayoutRevision: options.getLayoutRevision(),
      })
    );
  }

  function requestToggleColumnLock(lock: BaseIngestColumnLockView, nextLocked: boolean): void {
    if (busy.value || lock.locked === nextLocked) return;
    if (!nextLocked) {
      pendingUnlockLock.value = lock;
      return;
    }
    void applyColumnLock(lock, true);
  }

  function cancelUnlockColumnLock(): void {
    if (busy.value) return;
    pendingUnlockLock.value = null;
  }

  async function confirmUnlockColumnLock(): Promise<boolean> {
    const target = pendingUnlockLock.value;
    if (!target || busy.value) return false;
    const ok = await applyColumnLock(target, false);
    pendingUnlockLock.value = null;
    return ok;
  }

  return {
    isOpen,
    loading,
    busy,
    errorMessage,
    sources,
    selectedSourceId,
    selectedSource,
    pendingUnbindSource,
    pendingUnlockLock,
    open,
    close,
    refresh,
    selectSource,
    enableRule,
    pauseRule,
    pauseSource,
    requestUnbindSource,
    cancelUnbindSource,
    confirmUnbindSource,
    requestToggleColumnLock,
    cancelUnlockColumnLock,
    confirmUnlockColumnLock,
  };
}

export type BaseIngestPanelController = ReturnType<typeof useBaseIngestPanel>;
