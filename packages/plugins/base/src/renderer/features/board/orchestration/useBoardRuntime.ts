import { recordTitleColumn } from '../../../../shared/features/baseDocument/recordTitle';
import { useBaseRowSubscription } from '../../rowWindowTransport/useBaseRowSubscription';
import { buildViewRowQuery } from '../../rowWindowTransport/buildViewRowQuery';
import type { JsonValue } from '@app/schemas';
import { errorToString } from '@linnya/foundation';
import type { SemanticRecordGroupKey } from '@app/schemas/semantic-field-values';
import type { BaseRowChange, BaseWindowRow } from '@plugin/base/shared';
import { computed, onScopeDispose, shallowRef, watch, type ComputedRef } from 'vue';
import {
  RowWindowCache,
  cloneUndoJsonValue,
  formatGridWriteFailure,
  type BaseGridColumn,
  type BaseGridTableSource,
  type GridGroupBucket,
  type GridTranslateFn,
  type TableUndoStep,
} from '../../grid';
import { formatBoardMessage } from '../definitions/boardMessages';
import type { BaseBoardLane } from '../definitions/boardTypes';
import {
  buildBoardLanes,
  computeBoardIntraLaneAfterRowId,
  listBoardGroupableColumns,
  resolveBoardCardColumns,
  resolveBoardGroupColumn,
} from '../functions/boardModel';

export interface UseBoardRuntimeOptions {
  readonly table: ComputedRef<BaseGridTableSource>;
  readonly columns: ComputedRef<readonly BaseGridColumn[]>;
  readonly groupColumnId: ComputedRef<string | null | undefined>;
  readonly cardColumnIds: ComputedRef<readonly string[] | undefined>;
  readonly titleColumnId?: ComputedRef<string | null | undefined>;
  readonly prefetchEnabled: ComputedRef<boolean>;
  readonly translate: ComputedRef<GridTranslateFn>;
  readonly onRecordUndoStep?: (step: TableUndoStep) => void;
}

interface LaneViewportDemand {
  readonly visibleFirst: number;
  readonly visibleLast: number;
  readonly renderFirst: number;
  readonly renderLast: number;
}

/**
 * 看板视图运行态：经共用合同 `source.groups` 读取各列行数、为每列懒建分块 `RowWindowCache`，
 * 手动排序跨泳道拖动走原子 `operations.moveBoardCard` 一次提交改值与落位（失败整卡回原处并提示），
 * 同泳道排序走 `operations.moveRows`。
 */
export function useBoardRuntime(options: UseBoardRuntimeOptions) {
  const buckets = shallowRef<readonly GridGroupBucket[]>([]);
  const revision = shallowRef(0);
  const loading = shallowRef(false);
  const notice = shallowRef<string | null>(null);
  const noticeIsError = shallowRef<boolean>(true);
  const movingRowId = shallowRef<string | null>(null);

  const laneCaches = new Map<string, RowWindowCache>();
  const laneDemands = new Map<string, LaneViewportDemand>();
  let loadGeneration = 0;

  const groupableColumns = computed(() => listBoardGroupableColumns(options.columns.value));
  const activeGroupColumn = computed(() =>
    resolveBoardGroupColumn(options.columns.value, options.groupColumnId.value)
  );
  const titleColumn = computed(() => {
    const requested = options.titleColumnId?.value;
    if (requested !== undefined) {
      return requested === null
        ? null
        : (options.columns.value.find(column => column.id === requested) ?? null);
    }
    return recordTitleColumn(options.columns.value);
  });
  const cardColumns = computed(() =>
    resolveBoardCardColumns(
      options.columns.value,
      activeGroupColumn.value?.id ?? null,
      options.cardColumnIds.value,
      titleColumn.value?.id ?? null
    )
  );
  const hasGroupsPort = computed(() => Boolean(options.table.value.source.groups));
  const canAddCard = computed(() => Boolean(options.table.value.source.operations?.addRow));
  const isManualOrder = computed(() => (options.table.value.sorts?.length ?? 0) === 0);
  const addingLaneKeyId = shallowRef<string | null>(null);

  const requestedColumnIds = computed<readonly string[]>(() => {
    const ids = new Set<string>();
    if (titleColumn.value) ids.add(titleColumn.value.id);
    if (activeGroupColumn.value) ids.add(activeGroupColumn.value.id);
    for (const col of cardColumns.value) ids.add(col.id);
    return [...ids];
  });

  const lanes = computed<readonly BaseBoardLane[]>(() => {
    const col = activeGroupColumn.value;
    if (!col) return [];
    return buildBoardLanes(col, buckets.value, options.translate.value);
  });

  const rowQuery = computed(() => buildViewRowQuery(options.table.value));

  function ensureLaneCache(lane: BaseBoardLane): RowWindowCache {
    const existing = laneCaches.get(lane.keyId);
    if (existing) return existing;
    const col = activeGroupColumn.value;
    const cache = new RowWindowCache({
      prefetchEnabled: options.prefetchEnabled.value,
      onUpdate: () => {
        revision.value += 1;
      },
    });
    if (col) {
      cache.resetQuery(options.table.value.source, {
        ...rowQuery.value,
        group: { columnId: col.id, key: lane.key },
      });
    }
    laneCaches.set(lane.keyId, cache);
    return cache;
  }

  function syncLaneViewport(laneKeyId: string, demand: LaneViewportDemand): void {
    laneDemands.set(laneKeyId, demand);
    const lane = lanes.value.find(item => item.keyId === laneKeyId);
    if (!lane || lane.count === 0) return;
    const colIds = requestedColumnIds.value;
    if (colIds.length === 0 || demand.renderLast < demand.renderFirst) return;
    const cache = ensureLaneCache(lane);
    cache.syncViewport({
      totalRows: lane.count,
      visibleFirst: Math.min(demand.visibleFirst, lane.count - 1),
      visibleLast: Math.min(demand.visibleLast, lane.count - 1),
      renderFirst: Math.min(demand.renderFirst, lane.count - 1),
      renderLast: Math.min(demand.renderLast, lane.count - 1),
      columnIds: colIds,
    });
  }

  function resyncAllDemands(): void {
    for (const [keyId, demand] of laneDemands.entries()) {
      syncLaneViewport(keyId, demand);
    }
  }

  function getLaneCard(laneKeyId: string, cardIndex: number): BaseWindowRow | undefined {
    // 读取 revision 建立响应式依赖，确保块到达后驱动视图刷新。
    void revision.value;
    return laneCaches.get(laneKeyId)?.getRow(cardIndex);
  }

  function isLaneVisibleLoaded(laneKeyId: string): boolean {
    const lane = lanes.value.find(item => item.keyId === laneKeyId);
    if (!lane || lane.count === 0) return true;
    const demand = laneDemands.get(laneKeyId);
    if (!demand) return true;
    const cache = laneCaches.get(laneKeyId);
    if (!cache) return false;
    const last = Math.min(demand.visibleLast, lane.count - 1);
    const first = Math.min(demand.visibleFirst, last);
    if (last < first) return true;
    return cache.isRangeLoaded(first, last, requestedColumnIds.value);
  }

  function isAllVisibleLanesLoaded(): boolean {
    return lanes.value.every(lane => isLaneVisibleLoaded(lane.keyId));
  }

  async function reloadBoard(): Promise<void> {
    const col = activeGroupColumn.value;
    const groupsFn = options.table.value.source.groups;
    const myGen = ++loadGeneration;
    laneCaches.clear();
    if (!col || !groupsFn) {
      buckets.value = [];
      revision.value += 1;
      return;
    }
    loading.value = true;
    try {
      const reply = await groupsFn(rowQuery.value, col.id);
      if (myGen !== loadGeneration) return;
      buckets.value = reply.groups;
      revision.value += 1;
      resyncAllDemands();
    } catch (error) {
      if (myGen !== loadGeneration) return;
      notice.value = errorToString(error);
    } finally {
      if (myGen === loadGeneration) loading.value = false;
    }
  }

  async function moveCardToLane(params: {
    readonly row: BaseWindowRow;
    readonly sourceLaneKeyId: string;
    readonly sourceIndex?: number;
    readonly targetLaneKey: SemanticRecordGroupKey;
    readonly targetLaneKeyId: string;
    readonly targetIndex?: number;
    readonly placement?: 'before' | 'after';
  }): Promise<boolean> {
    const col = activeGroupColumn.value;
    if (!col) return false;
    if (params.sourceLaneKeyId === params.targetLaneKeyId) {
      if (params.targetIndex !== undefined && params.placement) {
        return reorderCardInLane({
          laneKeyId: params.sourceLaneKeyId,
          sourceIndex: params.sourceIndex,
          row: params.row,
          targetIndex: params.targetIndex,
          placement: params.placement,
        });
      }
      return false;
    }

    const beforeValue = cloneUndoJsonValue(params.row.cells[col.id]);
    const sourceCache = laneCaches.get(params.sourceLaneKeyId);
    const previousAfterRowId =
      params.sourceIndex !== undefined && params.sourceIndex > 0
        ? (sourceCache?.getRow(params.sourceIndex - 1)?.rowId ?? null)
        : null;

    const moveBoardCard = options.table.value.source.operations?.moveBoardCard;
    const useAtomicPlacement = isManualOrder.value && Boolean(moveBoardCard);
    let atomicAfterRowId: string | null | undefined;
    if (useAtomicPlacement) {
      if (params.targetIndex !== undefined && params.placement) {
        const targetCache = laneCaches.get(params.targetLaneKeyId);
        atomicAfterRowId = computeBoardIntraLaneAfterRowId({
          draggedRowId: params.row.rowId,
          targetIndex: params.targetIndex,
          placement: params.placement,
          getRowIdAt: idx => targetCache?.getRow(idx)?.rowId,
        });
        // 目标锚点尚未落进窗口缓存时拒绝半成写入，回到原处并提示刷新重试。
        if (atomicAfterRowId === undefined) {
          notice.value = formatBoardMessage(options.translate.value, 'base.board.moveFailed', {
            reason: formatBoardMessage(options.translate.value, 'base.board.loadingCard'),
          });
          await reloadBoard();
          return false;
        }
      } else {
        // 拖入空泳道或卡片菜单移列时：在目标泳道顶部一次完成改值与落位。
        atomicAfterRowId = null;
      }
    }

    // 对话正领着这张卡片时，换到进行中以外的泳道会结束领取，先让人确认。
    const confirm = options.table.value.source.confirmCellWrite;
    if (
      confirm &&
      !(await confirm({
        containerId: options.table.value.containerId,
        rowId: params.row.rowId,
        columnId: col.id,
        expectedVersion: params.row.version,
        value: params.targetLaneKey,
      }))
    ) {
      await reloadBoard();
      return false;
    }

    movingRowId.value = params.row.rowId;
    notice.value = null;
    try {
      const usedAtomicMove = Boolean(useAtomicPlacement && moveBoardCard && atomicAfterRowId !== undefined);
      const receipt =
        usedAtomicMove && moveBoardCard && atomicAfterRowId !== undefined
          ? await moveBoardCard({
              containerId: options.table.value.containerId,
              rowId: params.row.rowId,
              columnId: col.id,
              expectedVersion: params.row.version,
              value: params.targetLaneKey,
              afterRowId: atomicAfterRowId,
            })
          : await options.table.value.source.writeCell({
              containerId: options.table.value.containerId,
              rowId: params.row.rowId,
              columnId: col.id,
              expectedVersion: params.row.version,
              value: params.targetLaneKey,
            });

      if (!receipt.ok) {
        notice.value = receipt.code === 'version_conflict'
          ? formatBoardMessage(options.translate.value, 'base.board.moveConflict')
          : formatBoardMessage(options.translate.value, 'base.board.moveFailed', {
              reason: formatGridWriteFailure(options.translate.value, receipt),
            });
        await reloadBoard();
        return false;
      }

      if (usedAtomicMove && atomicAfterRowId !== undefined) {
        options.onRecordUndoStep?.({
          kind: 'moveBoardCard',
          rowId: params.row.rowId,
          columnId: col.id,
          beforeValue,
          afterValue: cloneUndoJsonValue(params.targetLaneKey),
          previousAfterRowId,
          nextAfterRowId: atomicAfterRowId,
          baseVersion: params.row.version,
          version: receipt.result.version,
        });
      } else {
        options.onRecordUndoStep?.({
          kind: 'cellWrites',
          cells: [
            {
              rowId: params.row.rowId,
              columnId: col.id,
              beforeValue,
              afterValue: cloneUndoJsonValue(params.targetLaneKey),
              baseVersion: params.row.version,
              version: receipt.result.version,
            },
          ],
        });
      }

      await reloadBoard();
      return true;
    } catch (error) {
      notice.value = formatBoardMessage(options.translate.value, 'base.board.moveFailed', {
        reason: errorToString(error),
      });
      await reloadBoard();
      return false;
    } finally {
      movingRowId.value = null;
    }
  }

  async function reorderCardInLane(params: {
    readonly laneKeyId: string;
    readonly sourceIndex?: number;
    readonly row: BaseWindowRow;
    readonly targetIndex: number;
    readonly placement: 'before' | 'after';
  }): Promise<boolean> {
    if (!isManualOrder.value) {
      noticeIsError.value = false;
      notice.value = formatBoardMessage(options.translate.value, 'base.board.reorderDisabledSorted');
      return false;
    }
    const moveRows = options.table.value.source.operations?.moveRows;
    if (!moveRows) {
      noticeIsError.value = true;
      notice.value = formatBoardMessage(options.translate.value, 'base.board.reorderUnavailable');
      return false;
    }
    const cache = laneCaches.get(params.laneKeyId);
    const previousAfterRowId =
      params.sourceIndex !== undefined && params.sourceIndex > 0
        ? (cache?.getRow(params.sourceIndex - 1)?.rowId ?? null)
        : null;
    const afterRowId = computeBoardIntraLaneAfterRowId({
      draggedRowId: params.row.rowId,
      targetIndex: params.targetIndex,
      placement: params.placement,
      getRowIdAt: idx => cache?.getRow(idx)?.rowId,
    });
    if (afterRowId === undefined) return false;

    movingRowId.value = params.row.rowId;
    notice.value = null;
    try {
      const receipt = await moveRows({
        containerId: options.table.value.containerId,
        rows: [{ rowId: params.row.rowId, expectedVersion: params.row.version }],
        afterRowId,
      });
      if (!receipt.ok) {
        notice.value = formatBoardMessage(options.translate.value, 'base.board.reorderFailed', {
          reason: formatGridWriteFailure(options.translate.value, receipt),
        });
        await reloadBoard();
        return false;
      }
      const nextVersion = receipt.result[0]?.version ?? params.row.version + 1;
      options.onRecordUndoStep?.({
        kind: 'moveRows',
        rows: [
          {
            rowId: params.row.rowId,
            baseVersion: params.row.version,
            version: nextVersion,
          },
        ],
        previousAfterRowId,
        nextAfterRowId: afterRowId,
      });
      await reloadBoard();
      return true;
    } catch (error) {
      notice.value = formatBoardMessage(options.translate.value, 'base.board.reorderFailed', {
        reason: errorToString(error),
      });
      await reloadBoard();
      return false;
    } finally {
      movingRowId.value = null;
    }
  }

  async function createCardInLane(params: {
    readonly lane: BaseBoardLane;
    readonly title?: string;
  }): Promise<{ readonly rowId: string; readonly version: number } | null> {
    const col = activeGroupColumn.value;
    const addRow = options.table.value.source.operations?.addRow;
    if (!col || !addRow) return null;

    addingLaneKeyId.value = params.lane.keyId;
    notice.value = null;
    try {
      let afterRowId: string | null = null;
      if (params.lane.count > 0) {
        const lastIndex = params.lane.count - 1;
        const cachedLast = laneCaches.get(params.lane.keyId)?.getRow(lastIndex);
        if (cachedLast) {
          afterRowId = cachedLast.rowId;
        } else {
          try {
            const page = await options.table.value.source.readWindow({
              ...rowQuery.value,
              group: { columnId: col.id, key: params.lane.key },
              columnIds: [col.id],
              window: { kind: 'range', start: lastIndex, limit: 1 },
            });
            afterRowId = page.rows[0]?.rowId ?? null;
          } catch {
            afterRowId = null;
          }
        }
      }

      const cells: Record<string, JsonValue> = {
        [col.id]: params.lane.key,
      };
      const trimmedTitle = params.title?.trim() ?? '';
      if (trimmedTitle && titleColumn.value && titleColumn.value.id !== col.id) {
        cells[titleColumn.value.id] = trimmedTitle;
      }

      const receipt = await addRow({
        containerId: options.table.value.containerId,
        afterRowId,
        cells,
      });
      if (!receipt.ok) {
        notice.value = formatBoardMessage(options.translate.value, 'base.board.addCardFailed', {
          reason: formatGridWriteFailure(options.translate.value, receipt),
        });
        return null;
      }
      options.onRecordUndoStep?.({
        kind: 'addRows',
        rows: [{ rowId: receipt.result.rowId, baseVersion: 0, version: receipt.result.version }],
      });
      await reloadBoard();
      return receipt.result;
    } catch (error) {
      notice.value = formatBoardMessage(options.translate.value, 'base.board.addCardFailed', {
        reason: errorToString(error),
      });
      return null;
    } finally {
      addingLaneKeyId.value = null;
    }
  }

  function clearNotice(): void {
    notice.value = null;
    noticeIsError.value = true;
  }

  function handleRowChange(change: BaseRowChange): void {
    if (change.containerId !== options.table.value.containerId) return;
    if (movingRowId.value === change.rowId) return;
    void reloadBoard();
  }

  useBaseRowSubscription(options.table, handleRowChange);

  watch(
    [
      () => options.table.value.source,
      () => options.table.value.containerId,
      () => options.table.value.filter,
      () => options.table.value.sorts,
      activeGroupColumn,
    ],
    () => {

      void reloadBoard();
    },
    { immediate: true, deep: true }
  );

  watch(requestedColumnIds, () => {
    resyncAllDemands();
  });

  watch(options.prefetchEnabled, enabled => {
    for (const cache of laneCaches.values()) {
      cache.setPrefetchEnabled(enabled);
    }
  });

  onScopeDispose(() => {
    loadGeneration += 1;
    laneCaches.clear();
  });

  return {
    groupableColumns,
    activeGroupColumn,
    titleColumn,
    cardColumns,
    lanes,
    hasGroupsPort,
    canAddCard,
    addingLaneKeyId,
    isManualOrder,
    loading,
    revision,
    notice,
    noticeIsError,
    movingRowId,
    clearNotice,
    syncLaneViewport,
    getLaneCard,
    isLaneVisibleLoaded,
    isAllVisibleLanesLoaded,
    moveCardToLane,
    reorderCardInLane,
    createCardInLane,
    reloadBoard,
  };
}
