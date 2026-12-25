import { errorToString } from '@linnya/foundation';
import type {
  BaseColumnOperations,
  BaseIngestBatchReceipt,
  BaseIngestColumnLockView,
  BaseIngestOperations,
  BaseIngestRuleView,
} from '@plugin/base/shared';
import { computed, shallowRef } from 'vue';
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
      const [rulesReply, batchesReply] = await Promise.all([
        ingest.listRules({ containerId, includeUnbound: true }),
        ingest.listBatches({ containerId, limit: DEFAULT_BATCH_LIMIT }),
      ]);
      if (requestId !== loadGeneration) return false;
      if (!rulesReply.ok) {
        errorMessage.value = rulesReply.message;
        return false;
      }
      if (!batchesReply.ok) {
        errorMessage.value = batchesReply.message;
        return false;
      }
      rules.value = rulesReply.result.rules;
      columnLocks.value = rulesReply.result.columnLocks;
      batches.value = batchesReply.result.batches;
      const nextPreferred =
        preferredSourceId !== undefined ? preferredSourceId : selectedSourceId.value;
      selectedSourceId.value = resolveSelectedIngestSourceId(sources.value, nextPreferred);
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
    loadGeneration += 1;
    isOpen.value = false;
    loading.value = false;
    busy.value = false;
    errorMessage.value = null;
    pendingUnbindSource.value = null;
    pendingUnlockLock.value = null;
  }

  function selectSource(sourceId: string): void {
    selectedSourceId.value = sourceId;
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
    busy.value = true;
    errorMessage.value = null;
    try {
      const reply = await action(ingest, containerId);
      if (!reply.ok) {
        errorMessage.value = reply.message;
        return false;
      }
      await options.onLayoutChanged?.();
      await refresh();
      return true;
    } catch (error) {
      errorMessage.value = errorToString(error);
      return false;
    } finally {
      busy.value = false;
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
    const containerId = options.containerId();
    const columnOps = options.columnOperations();
    if (!containerId || !columnOps || busy.value) return false;
    busy.value = true;
    errorMessage.value = null;
    try {
      const tagId = options.getColumnTagId(lock.fieldId);
      const receipt = await columnOps.apply({
        kind: 'ingestLock',
        containerId,
        columnId: lock.fieldId,
        ...(tagId ? { tagId } : {}),
        locked: nextLocked,
        expectedLayoutRevision: options.getLayoutRevision(),
      });
      if (!receipt.ok) {
        errorMessage.value = receipt.message;
        return false;
      }
      await options.onLayoutChanged?.();
      await refresh();
      return true;
    } catch (error) {
      errorMessage.value = errorToString(error);
      return false;
    } finally {
      busy.value = false;
    }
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
