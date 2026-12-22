import { useBaseRowSubscription } from '../../rowWindowTransport/useBaseRowSubscription';
import { buildViewRowQuery } from '../../rowWindowTransport/buildViewRowQuery';
import type { JsonValue } from '@app/schemas';
import { errorToString } from '@linnya/foundation';
import { useFrameBatch } from '@linnya/renderer-ui';
import type { SemanticRecordGroupKey } from '@app/schemas/semantic-field-values';
import type { BaseRowChange, BaseWindowRow } from '@plugin/base/shared';
import { computed, getCurrentScope, onScopeDispose, shallowRef, watch, type ComputedRef } from 'vue';
import {
  RowWindowCache,
  type ViewportDemand,
  cloneUndoJsonValue,
  countFilterConditions,
  formatGridWriteFailure,
  type BaseGridColumn,
  type BaseGridTableSource,
  type GridGroupBucket,
  type GridTranslateFn,
  type TableUndoStep,
} from '../../grid';
import { createTableRow } from '../../grid/orchestration/createTableRow';
import { formatBoardMessage } from '../definitions/boardMessages';
import type {
  BaseBoardLane,
  BaseBoardPendingMove,
  BaseBoardSelectableColumn,
} from '../definitions/boardTypes';
import {
  buildBoardLanes,
  computeBoardInsertIndex,
  computeBoardIntraLaneAfterRowId,
  listBoardGroupableColumns,
  projectBoardLaneCounts,
  resolveBoardCardColumns,
  resolveBoardCardSourceIndex,
  resolveBoardGroupColumn,
} from '../functions/boardModel';

export interface UseBoardRuntimeOptions {
  readonly table: ComputedRef<BaseGridTableSource>;
  readonly columns: ComputedRef<readonly BaseGridColumn[]>;
  readonly groupColumnId: ComputedRef<string | null | undefined>;
  readonly cardColumnIds: ComputedRef<readonly string[] | undefined>;
  readonly titleColumnId: ComputedRef<string | null>;
  readonly prefetchEnabled: ComputedRef<boolean>;
  readonly translate: ComputedRef<GridTranslateFn>;
  readonly onRecordUndoStep?: (step: TableUndoStep) => void;
  readonly onOpenRecordDetail?: (rowId: string) => void;
}

interface LaneViewportDemand {
  readonly visibleFirst: number;
  readonly visibleLast: number;
  readonly renderFirst: number;
  readonly renderLast: number;
}

const FIRST_BLOCK_DEMAND: LaneViewportDemand = {
  visibleFirst: 0, visibleLast: 0, renderFirst: 0, renderLast: 0,
};

/**
 * 看板视图运行态：经共用合同 `source.groups` 读取各列行数、为每列懒建分块 `RowWindowCache`，
 * 刷新时先备齐各列可见卡片，再连同张数一次换上，期间继续显示原来的卡片；
 * 放下的卡片立刻按新位置显示，写入失败才回到原处。
 * 手动排序跨泳道拖动走原子 `operations.moveBoardCard` 一次提交改值与落位（失败整卡回原处并提示），
 * 同泳道排序走 `operations.moveRows`。
 */
export function useBoardRuntime(options: UseBoardRuntimeOptions) {
  const scope = getCurrentScope();
  /** 各列张数与取数时的分组列是同一批结果：换分组列期间仍按原来的列显示，不拿旧张数配新列。 */
  const published = shallowRef<{
    readonly column: BaseBoardSelectableColumn;
    readonly buckets: readonly GridGroupBucket[];
    readonly filtered: boolean;
  } | null>(null);
  const pendingMove = shallowRef<BaseBoardPendingMove | null>(null);
  const revision = shallowRef(0);
  const loading = shallowRef(false);
  const notice = shallowRef<string | null>(null);
  const noticeIsError = shallowRef<boolean>(true);
  const movingRowId = shallowRef<string | null>(null);

  let laneCaches = new Map<string, RowWindowCache>();
  const laneDemands = new Map<string, LaneViewportDemand>();
  let loadGeneration = 0;
  let disposed = false;

  const groupableColumns = computed(() => listBoardGroupableColumns(options.columns.value));
  const activeGroupColumn = computed(() =>
    resolveBoardGroupColumn(options.columns.value, options.groupColumnId.value)
  );
  const titleColumn = computed(() => {
    const id = options.titleColumnId.value;
    return id === null
      ? null
      : (options.columns.value.find(column => column.id === id) ?? null);
  });
  const cardColumns = computed(() =>
    resolveBoardCardColumns(
      options.columns.value,
      titleColumn.value?.id ?? null,
      activeGroupColumn.value?.id ?? null,
      options.cardColumnIds.value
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

  /** 与缓存一致的各列；界面用的 `lanes` 在它上面叠加尚未确认的移动。 */
  const loadedLanes = computed<readonly BaseBoardLane[]>(() => {
    const current = published.value;
    if (!current) return [];
    const active = activeGroupColumn.value;
    // 同一列改了选项名称或颜色时用最新的列定义，不必等重新取数。
    const column = active?.id === current.column.id ? active : current.column;
    return buildBoardLanes(column, current.buckets, options.translate.value);
  });
  const lanes = computed(() => projectBoardLaneCounts(loadedLanes.value, pendingMove.value));

  const rowQuery = computed(() => buildViewRowQuery(options.table.value));

  function createLaneCache(
    caches: Map<string, RowWindowCache>,
    column: BaseBoardSelectableColumn,
    lane: BaseBoardLane
  ): RowWindowCache {
    const cache = new RowWindowCache({
      prefetchEnabled: options.prefetchEnabled.value,
      onUpdate: () => {
        // 还没换上的新批次到货时不惊动界面。
        if (caches === laneCaches) revision.value += 1;
      },
    });
    caches.set(lane.keyId, cache);
    cache.resetQuery(options.table.value.source, {
      ...rowQuery.value,
      group: { columnId: column.id, key: lane.key },
    });
    return cache;
  }

  function viewportFor(lane: BaseBoardLane): ViewportDemand | null {
    const columnIds = requestedColumnIds.value;
    if (lane.count === 0 || columnIds.length === 0) return null;
    // 首次打开，或从“无匹配记录”恢复时，这一列还没有可见范围。先取第一块，换上时卡片已有内容。
    const known = laneDemands.get(lane.keyId);
    const demand = known && known.renderLast >= known.renderFirst ? known : FIRST_BLOCK_DEMAND;
    const last = lane.count - 1;
    return {
      totalRows: lane.count,
      visibleFirst: Math.min(demand.visibleFirst, last),
      visibleLast: Math.min(demand.visibleLast, last),
      renderFirst: Math.min(demand.renderFirst, last),
      renderLast: Math.min(demand.renderLast, last),
      columnIds,
    };
  }

  function syncLaneViewport(laneKeyId: string, demand: LaneViewportDemand): void {
    laneDemands.set(laneKeyId, demand);
    const column = published.value?.column;
    const lane = loadedLanes.value.find(item => item.keyId === laneKeyId);
    const viewport = lane && viewportFor(lane);
    if (!column || !viewport) return;
    const cache = laneCaches.get(laneKeyId) ?? createLaneCache(laneCaches, column, lane);
    cache.syncViewport(viewport);
  }

  function resyncAllDemands(): void {
    for (const [keyId, demand] of laneDemands.entries()) {
      syncLaneViewport(keyId, demand);
    }
  }

  function getLaneCard(laneKeyId: string, cardIndex: number): BaseWindowRow | undefined {
    // 读取 revision 建立响应式依赖，确保块到达后驱动视图刷新。
    void revision.value;
    const index = resolveBoardCardSourceIndex(pendingMove.value, laneKeyId, cardIndex);
    return index === 'moved' ? pendingMove.value?.row : laneCaches.get(laneKeyId)?.getRow(index);
  }

  function isLaneVisibleLoaded(laneKeyId: string): boolean {
    const lane = loadedLanes.value.find(item => item.keyId === laneKeyId);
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

  // 同一次提交按行逐条送达，合并到一帧只刷新一次；换查询、开始移动或离开看板时取消还没发出的这次。
  const reloadFrame = useFrameBatch(() => void reloadBoard());

  async function reloadBoard(): Promise<void> {
    reloadFrame.cancel();
    // 放下卡片后马上离开看板，写入照常完成，但没有画面要更新了。
    if (disposed) return;
    const column = activeGroupColumn.value;
    const groupsFn = options.table.value.source.groups;
    const myGen = ++loadGeneration;
    if (!column || !groupsFn) {
      laneCaches = new Map();
      published.value = null;
      pendingMove.value = null;
      revision.value += 1;
      return;
    }
    loading.value = true;
    try {
      const query = rowQuery.value;
      const reply = await groupsFn(query, column.id);
      if (myGen !== loadGeneration) return;
      const nextCaches = new Map<string, RowWindowCache>();
      await Promise.all(
        buildBoardLanes(column, reply.groups, options.translate.value).map(async lane => {
          const viewport = viewportFor(lane);
          if (viewport) await createLaneCache(nextCaches, column, lane).loadViewport(viewport);
        })
      );
      if (myGen !== loadGeneration) return;
      laneCaches = nextCaches;
      published.value = {
        column,
        buckets: reply.groups,
        filtered: countFilterConditions(query.filter) > 0,
      };
      pendingMove.value = null;
      revision.value += 1;
      // 取数期间用户可能已经滚动，按现在的视口补齐。
      resyncAllDemands();
    } catch (error) {
      if (myGen !== loadGeneration) return;
      pendingMove.value = null;
      notice.value = errorToString(error);
    } finally {
      if (myGen === loadGeneration) loading.value = false;
    }
  }

  /** 写入已有结果、正在做收尾刷新。写入期间的变更由这次刷新带上，刷新开始后才到的不一定读得到。 */
  let settling = false;
  let changedWhileSettling = false;

  /**
   * 移动期间先不换数据，免得写入前的旧位置盖掉刚放下的卡片；移动结束时总会刷新一次。
   * 已经在途的刷新也作废，它读到的是写入前的位置。
   */
  function beginMove(rowId: string): void {
    reloadFrame.cancel();
    loadGeneration += 1;
    movingRowId.value = rowId;
  }

  function settleMove(): Promise<void> {
    settling = true;
    return reloadBoard();
  }

  function endMove(): void {
    movingRowId.value = null;
    settling = false;
    if (!changedWhileSettling) return;
    changedWhileSettling = false;
    reloadFrame.request();
  }

  /** 先按移动后的结果显示。原卡不在缓存里（例如已被刷新移走）时不投影，等写入后刷新。 */
  function showPendingMove(params: {
    readonly row: BaseWindowRow;
    readonly sourceLaneKeyId: string;
    readonly targetLaneKeyId: string;
    readonly targetIndex?: number;
    readonly placement?: 'before' | 'after';
  }): void {
    const sourceIndex = laneCaches.get(params.sourceLaneKeyId)?.getRowIndex(params.row.rowId);
    if (sourceIndex === undefined) return;
    pendingMove.value = {
      row: params.row,
      sourceLaneKeyId: params.sourceLaneKeyId,
      sourceIndex,
      targetLaneKeyId: params.targetLaneKeyId,
      insertIndex: computeBoardInsertIndex({
        sameLane: params.sourceLaneKeyId === params.targetLaneKeyId,
        sourceIndex,
        targetIndex: params.targetIndex,
        placement: params.placement,
      }),
    };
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

    beginMove(params.row.rowId);
    showPendingMove(params);
    notice.value = null;
    try {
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
        pendingMove.value = null;
        await settleMove();
        return false;
      }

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
        pendingMove.value = null;
        notice.value = receipt.code === 'version_conflict'
          ? formatBoardMessage(options.translate.value, 'base.board.moveConflict')
          : formatBoardMessage(options.translate.value, 'base.board.moveFailed', {
              reason: formatGridWriteFailure(options.translate.value, receipt),
            });
        await settleMove();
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

      await settleMove();
      return true;
    } catch (error) {
      pendingMove.value = null;
      notice.value = formatBoardMessage(options.translate.value, 'base.board.moveFailed', {
        reason: errorToString(error),
      });
      await settleMove();
      return false;
    } finally {
      endMove();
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

    beginMove(params.row.rowId);
    showPendingMove({
      row: params.row,
      sourceLaneKeyId: params.laneKeyId,
      targetLaneKeyId: params.laneKeyId,
      targetIndex: params.targetIndex,
      placement: params.placement,
    });
    notice.value = null;
    try {
      const receipt = await moveRows({
        containerId: options.table.value.containerId,
        rows: [{ rowId: params.row.rowId, expectedVersion: params.row.version }],
        afterRowId,
      });
      if (!receipt.ok) {
        pendingMove.value = null;
        notice.value = formatBoardMessage(options.translate.value, 'base.board.reorderFailed', {
          reason: formatGridWriteFailure(options.translate.value, receipt),
        });
        await settleMove();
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
      await settleMove();
      return true;
    } catch (error) {
      pendingMove.value = null;
      notice.value = formatBoardMessage(options.translate.value, 'base.board.reorderFailed', {
        reason: errorToString(error),
      });
      await settleMove();
      return false;
    } finally {
      endMove();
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

      const table = options.table.value;
      const receipt = await createTableRow({
        source: table.source,
        containerId: table.containerId,
        filter: table.filter,
        sorts: table.sorts,
        asOf: table.asOf,
        groupDateUnit: table.groupDateUnit,
        columns: options.columns.value,
        hiddenColumns: table.hiddenColumns,
        afterRowId,
        cells,
        translate: options.translate.value,
        openRowDetail: options.onOpenRecordDetail,
        isActive: () => Boolean(scope?.active),
      });
      if (!receipt.ok) {
        notice.value = formatBoardMessage(options.translate.value, 'base.board.addCardFailed', {
          reason: formatGridWriteFailure(options.translate.value, receipt),
        });
        return null;
      }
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
    if (movingRowId.value === null) reloadFrame.request();
    else if (settling) changedWhileSettling = true;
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
    disposed = true;
    loadGeneration += 1;
    laneCaches = new Map();
  });

  return {
    groupableColumns,
    activeGroupColumn,
    titleColumn,
    cardColumns,
    lanes,
    /** 当前各列是不是带筛选查出来的。换筛选后旧结果还会留一会儿，空状态按它说明原因。 */
    resultFiltered: computed(() => published.value?.filtered ?? false),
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
