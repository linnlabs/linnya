import { useTimer } from '@linnya/renderer-ui';
import { computed, onScopeDispose, shallowRef } from 'vue';
import type { BaseGridColumn, BaseGridTableSource, BaseQueryRowReader } from '../../grid';
import type { BaseRecordDetailPreload } from '../definitions/recordDetailTypes';
import { mergeAllDetailColumns } from '../functions/recordDetailFields';
import { readRecordDetail } from './readRecordDetail';

/**
 * 详情关闭状态下预读记录的慢读兜底阈值（毫秒）：
 * 本地 IPC + SQLite 单行读取通常在 10～30ms 内完成，取 150ms 留足抖动余量，保证常规打开
 * 一定读完再挂载、首帧即内容；同时落在“即时反馈”与“明显等待”的人机感知边界（约 100～200ms）
 * 内且短于切行变淡的 300ms 延迟，读取确实很慢时能及时弹出面板读取态，不让点击显得无反应。
 */
export const DETAIL_PRELOAD_FALLBACK_MS = 150;

export interface UseRecordDetailOpenOptions {
  /** 按当前视图读的表（详情的位置和上下条）。 */
  readonly resolveTable: () => BaseGridTableSource | undefined;
  /** 按给定查询读：记录被当前筛选排除时按全表回读。 */
  readonly tableRows: () => BaseQueryRowReader;
  readonly columns: () => readonly BaseGridColumn[];
  readonly hiddenColumns: () => readonly BaseGridColumn[];
  /** 分组网格中用于识别用户此次点击对应的分组；非分组视图返回 null。 */
  readonly resolveTargetOccurrenceKey?: (rowId: string) => string | null;
  /** 分组网格中面板当前停在的分组；非分组视图返回 null。 */
  readonly resolveCurrentOccurrenceKey?: (rowId: string) => string | null;
  /** 从视图显式打开记录前调用（例如清除分组详情源的旧浏览记忆，改按当前选中格定位）。 */
  readonly prepareOpenFromView?: () => void;
  /** 慢读兜底阈值，默认 DETAIL_PRELOAD_FALLBACK_MS；测试可覆盖。 */
  readonly slowThresholdMs?: number;
}

function sameColumnIds(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((id, index) => id === b[index]);
}

/**
 * 编排记录详情面板的打开、预读、慢读兜底与同一行去重 / 跨分组重定位：
 * - 详情关闭时先预读全部列（可见 + 隐藏），快读完再挂载面板，首帧即呈现完整记录；
 * - 超过慢读阈值仍未返回时先挂载面板并移交在途 Promise，显示读取态且不重复发起查询；
 * - 详情已开时切到另一行直接更新 rowId，保持原有的旧记录变淡、读完替换语义；
 * - 重复打开同一行同一处时不做重挂载也不重读；分组视图切到同一行的另一处时后台重定位后原地更新。
 */
export function useRecordDetailOpen(options: UseRecordDetailOpenOptions) {
  const detailRow = shallowRef<string | null>(null);
  const pendingRowId = shallowRef<string | null>(null);
  const preloaded = shallowRef<BaseRecordDetailPreload | null>(null);
  const active = computed(() => Boolean(detailRow.value || pendingRowId.value));

  const slowTimer = useTimer();
  const slowThresholdMs = options.slowThresholdMs ?? DETAIL_PRELOAD_FALLBACK_MS;

  let openGeneration = 0;
  let preloadToken = 0;
  let pendingOccurrenceKey: string | null = null;
  let repositioningOccurrenceKey: string | null = null;

  function currentColumnIds(): readonly string[] {
    return mergeAllDetailColumns(options.columns(), options.hiddenColumns()).map(
      entry => entry.column.id
    );
  }

  function close(): void {
    openGeneration += 1;
    slowTimer.cancel();
    pendingRowId.value = null;
    pendingOccurrenceKey = null;
    repositioningOccurrenceKey = null;
    detailRow.value = null;
    preloaded.value = null;
  }

  function selectFromPanel(rowId: string): void {
    openGeneration += 1;
    slowTimer.cancel();
    pendingRowId.value = null;
    pendingOccurrenceKey = null;
    repositioningOccurrenceKey = null;
    // 面板内部上一条/下一条在相邻多选组遇到同一行时，由 useRecordDetail 原地接纳预读结果，这里不重挂载。
    if (detailRow.value === rowId) return;
    preloaded.value = null;
    detailRow.value = rowId;
  }

  function openFromView(rowId: string): void {
    const targetOcc = options.resolveTargetOccurrenceKey?.(rowId) ?? null;

    if (detailRow.value !== null) {
      if (detailRow.value !== rowId) {
        openGeneration += 1;
        slowTimer.cancel();
        pendingRowId.value = null;
        pendingOccurrenceKey = null;
        repositioningOccurrenceKey = null;
        options.prepareOpenFromView?.();
        preloaded.value = null;
        detailRow.value = rowId;
        return;
      }

      const currentOcc = options.resolveCurrentOccurrenceKey?.(rowId) ?? null;
      if (targetOcc === null || targetOcc === currentOcc) {
        // 重复打开当前正在展示的同一处记录，不重挂载也不重读；若此前在跨组重定位途中则取消它。
        if (repositioningOccurrenceKey !== null) {
          openGeneration += 1;
          repositioningOccurrenceKey = null;
        }
        return;
      }
      if (targetOcc === repositioningOccurrenceKey) return;

      // 分组视图里从视图点开同一行的另一处：保持面板挂载与当前内容可见，读完新位置后原地更新。
      const myGen = ++openGeneration;
      repositioningOccurrenceKey = targetOcc;
      options.prepareOpenFromView?.();
      const table = options.resolveTable();
      if (!table) {
        repositioningOccurrenceKey = null;
        return;
      }
      const columnIds = currentColumnIds();
      void readRecordDetail({
        table,
        tableRows: options.tableRows(),
        rowId,
        columnIds,
        isStale: () => myGen !== openGeneration,
      }).then(
        result => {
          if (myGen !== openGeneration || detailRow.value !== rowId) return;
          repositioningOccurrenceKey = null;
          if (!result) return;
          if (
            options.resolveTable()?.containerId !== table.containerId ||
            !sameColumnIds(columnIds, currentColumnIds())
          ) {
            return;
          }
          preloaded.value = {
            kind: 'loaded',
            token: ++preloadToken,
            rowId,
            result,
          };
        },
        error => {
          if (myGen !== openGeneration || detailRow.value !== rowId) return;
          repositioningOccurrenceKey = null;
          preloaded.value = {
            kind: 'error',
            token: ++preloadToken,
            rowId,
            error,
          };
        }
      );
      return;
    }

    // 正在预读同一行同一处（例如双击第二下落在预读窗口内），沿用已有预读不重复请求。
    if (pendingRowId.value === rowId && pendingOccurrenceKey === targetOcc) return;

    const myGen = ++openGeneration;
    slowTimer.cancel();
    repositioningOccurrenceKey = null;
    pendingRowId.value = rowId;
    pendingOccurrenceKey = targetOcc;

    const table = options.resolveTable();
    if (!table) {
      pendingRowId.value = null;
      pendingOccurrenceKey = null;
      return;
    }
    options.prepareOpenFromView?.();
    const columnIds = currentColumnIds();

    let handedOff = false;
    const readPromise = readRecordDetail({
      table,
      tableRows: options.tableRows(),
      rowId,
      columnIds,
      isStale: () => myGen !== openGeneration,
    });

    slowTimer.start(() => {
      if (myGen !== openGeneration || detailRow.value !== null) return;
      handedOff = true;
      const latestTable = options.resolveTable();
      const reusable =
        latestTable?.containerId === table.containerId &&
        sameColumnIds(columnIds, currentColumnIds());
      preloaded.value = reusable
        ? {
            kind: 'pending',
            token: ++preloadToken,
            rowId,
            promise: readPromise,
          }
        : null;
      detailRow.value = rowId;
      pendingRowId.value = null;
      pendingOccurrenceKey = null;
    }, slowThresholdMs);

    void readPromise.then(
      result => {
        if (handedOff || myGen !== openGeneration) return;
        slowTimer.cancel();
        const latestTable = options.resolveTable();
        if (
          !result ||
          latestTable?.containerId !== table.containerId ||
          !sameColumnIds(columnIds, currentColumnIds())
        ) {
          // 预读期间表或列集合已变更时退回面板常规首读，避免展示缺列快照。
          preloaded.value = null;
        } else {
          preloaded.value = {
            kind: 'loaded',
            token: ++preloadToken,
            rowId,
            result,
          };
        }
        detailRow.value = rowId;
        pendingRowId.value = null;
        pendingOccurrenceKey = null;
      },
      error => {
        if (handedOff || myGen !== openGeneration) return;
        slowTimer.cancel();
        preloaded.value = {
          kind: 'error',
          token: ++preloadToken,
          rowId,
          error,
        };
        detailRow.value = rowId;
        pendingRowId.value = null;
        pendingOccurrenceKey = null;
      }
    );
  }

  onScopeDispose(() => {
    openGeneration += 1;
    slowTimer.cancel();
  });

  return {
    detailRow,
    pendingRowId,
    active,
    preloaded,
    openFromView,
    selectFromPanel,
    close,
  };
}
