import type { JsonValue } from '@app/schemas';
import type {
  BaseGenerationItem,
  BaseGenerationOperations,
  BaseGenerationProgress,
  BaseGenerationSettings,
  BaseGenerationStart,
} from '@plugin/base/shared';
import type { BaseGridColumn } from '../features/grid';
import { appendAssetsToValue, parseAssetsValue } from '../features/grid';

interface MockBatch {
  readonly columnId: string;
  state: BaseGenerationProgress['state'];
  items: BaseGenerationItem[];
}

export interface DevGenerationPortOptions {
  readonly getRowCount: () => number;
  readonly getRowCells: (index: number) => Readonly<Record<string, JsonValue>>;
  readonly writeGeneratedCell: (
    rowId: string,
    columnId: string,
    value: JsonValue,
    batchId: string
  ) => void;
  readonly getColumns: () => readonly BaseGridColumn[];
  readonly missingImageModel?: boolean;
  readonly modelImageShapeKind?: 'size' | 'aspect_ratio' | null;
}

export interface DevGenerationController {
  readonly port: BaseGenerationOperations;
  /** 当某行依据列被人工改写后，把依赖该列的生成列对应行标记为 inputsChanged=true。 */
  readonly markInputColumnEdited: (rowId: string, editedColumnId: string) => void;
}

/**
 * 开发页假 AI 列控制器：模拟建列试跑（默认 5/3 行或 1 行）、铺开、停止取消、单格四态、
 * 按表行偏移精确查过期，供交互自检、单测与 Electron 实机截图使用。
 */
export function createDevGenerationController(
  options: DevGenerationPortOptions
): DevGenerationController {
  const settingsByCol = new Map<string, { revision: number; settings: BaseGenerationSettings }>();
  const batches = new Map<string, MockBatch>();
  const staleByCol = new Map<
    string,
    Map<string, { readonly inputsChanged: boolean; readonly settingsChanged: boolean }>
  >();
  let batchSeq = 1;

  for (const col of options.getColumns()) {
    if (col.generation) {
      settingsByCol.set(col.id, col.generation);
      // 预置两条“依据已变”行，便于直观检视单格已过期态与仅过期项铺开。
      staleByCol.set(
        col.id,
        new Map([
          ['r0', { inputsChanged: true, settingsChanged: false }],
          ['r4', { inputsChanged: true, settingsChanged: false }],
        ])
      );
    }
  }

  function applyRowGeneration(
    rowId: string,
    columnId: string,
    settings: BaseGenerationSettings,
    batchId: string
  ): BaseGenerationItem {
    const idx = Number(rowId.slice(1));
    const safeIdx = Number.isSafeInteger(idx) && idx >= 0 ? idx : 0;
    const cells = options.getRowCells(safeIdx);
    const firstInput = String(cells[settings.inputColumnIds[0] ?? 'c0'] ?? rowId);

    if (settings.kind === 'image') {
      if (options.missingImageModel) {
        return { id: rowId, state: 'failed', reason: 'image_generation.model_not_configured' };
      }
      if (
        options.modelImageShapeKind &&
        settings.shape.kind !== options.modelImageShapeKind
      ) {
        return { id: rowId, state: 'failed', reason: 'image_shape_mismatch' };
      }
      const existing = parseAssetsValue(cells[columnId]);
      const candidatePool = ['asset_keyframe_2', 'asset_keyframe_3', 'asset_portrait_1'];
      const generated = candidatePool[safeIdx % candidatePool.length];
      // 图片列追加候选，绝不覆盖既有选中封面。
      const nextValue = appendAssetsToValue(existing, [generated]);
      if (nextValue !== null) {
        options.writeGeneratedCell(rowId, columnId, nextValue, batchId);
      }
      staleByCol.get(columnId)?.delete(rowId);
      return { id: rowId, state: 'completed' };
    }

    const summary = `AI 摘要：${firstInput.slice(0, 18)}`;
    options.writeGeneratedCell(rowId, columnId, summary, batchId);
    staleByCol.get(columnId)?.delete(rowId);
    return { id: rowId, state: 'completed' };
  }

  function completeItems(
    batchId: string,
    rowIds: readonly string[]
  ): BaseGenerationStart {
    const batch = batches.get(batchId);
    if (!batch) return { status: 'invalid_request' };
    const col = options.getColumns().find(c => c.id === batch.columnId);
    const config = settingsByCol.get(batch.columnId) ?? col?.generation;
    if (!config) return { status: 'invalid_request' };
    batch.items = batch.items.map(item =>
      rowIds.includes(item.id)
        ? applyRowGeneration(item.id, batch.columnId, config.settings, batchId)
        : item
    );
    batch.state = batch.items.some(i => i.state === 'running') ? 'running' : 'finished';
    return { status: 'started', batchId };
  }

  const port: BaseGenerationOperations = {
    async configure(target) {
      const prev = settingsByCol.get(target.columnId);
      const nextRev = (prev?.revision ?? 0) + 1;
      settingsByCol.set(target.columnId, { revision: nextRev, settings: target.settings });
      return { revision: nextRev };
    },
    async submit(target) {
      const col = options.getColumns().find(c => c.id === target.columnId);
      const config = settingsByCol.get(target.columnId) ?? col?.generation;
      if (!config) return { status: 'invalid_request' };

      const total = options.getRowCount();
      let rowIds: string[] = [];
      if (target.scope.kind === 'sample') {
        const limit = target.scope.limit ?? (config.settings.kind === 'image' ? 3 : 5);
        rowIds = Array.from({ length: Math.min(total, limit) }, (_, i) => `r${i}`);
      } else if (target.scope.kind === 'regenerateCell') {
        rowIds = [target.scope.rowId];
      } else if (target.scope.kind === 'selected') {
        rowIds = [...target.scope.rowIds].slice(0, 500);
      } else if (target.scope.kind === 'stale') {
        rowIds = Array.from(staleByCol.get(target.columnId)?.keys() ?? []);
      } else {
        rowIds = Array.from({ length: Math.min(total, 500) }, (_, i) => `r${i}`);
      }

      if (rowIds.length === 0) {
        return { status: 'nothing_to_generate', items: [] };
      }

      const batchId = `dev_batch_${batchSeq++}`;
      const isLargeBatchDemo =
        (target.scope.kind === 'all' || target.scope.kind === 'empty') && rowIds.length >= 16;
      const isShapeMismatchDemo =
        config.settings.kind === 'image' &&
        Boolean(options.modelImageShapeKind) &&
        config.settings.shape.kind !== options.modelImageShapeKind;
      const items: BaseGenerationItem[] = rowIds.map((id, idx) => {
        if (isShapeMismatchDemo) {
          return applyRowGeneration(id, target.columnId, config.settings, batchId);
        }
        if (isLargeBatchDemo) {
          // 批量铺开演示：前 4 条完成，剩余保持运行/排队，点击停止可复现“已停止，未生成 N 行”且零失败。
          if (idx < 4) return applyRowGeneration(id, target.columnId, config.settings, batchId);
          return idx === 4 ? { id, state: 'running' } : { id, state: 'queued' };
        }
        // 试跑演示中留第 2 条运行中、第 3 条真失败、第 4 条人工改写跳过，同屏展示四态与列头失败数。
        if (target.scope.kind === 'sample' && rowIds.length >= 3 && idx === 1) {
          return { id, state: 'running' };
        }
        if (target.scope.kind === 'sample' && rowIds.length >= 3 && idx === 2) {
          return { id, state: 'failed', reason: 'provider_rejected' };
        }
        if (id === 'r3' && target.scope.kind !== 'regenerateCell') {
          return { id, state: 'skipped', reason: 'manual_value' };
        }
        return applyRowGeneration(id, target.columnId, config.settings, batchId);
      });

      const hasRunning = items.some(item => item.state === 'running');
      batches.set(batchId, {
        columnId: target.columnId,
        state: hasRunning ? 'running' : 'finished',
        items,
      });
      return { status: 'started', batchId };
    },
    async resume(_containerId, batchId) {
      const batch = batches.get(batchId);
      if (!batch || batch.state !== 'stopped') return { status: 'invalid_request' };
      return completeItems(
        batchId,
        batch.items.filter(i => i.state === 'not_started').map(i => i.id)
      );
    },
    async retry(_containerId, batchId, rowIds) {
      const items = batches.get(batchId)?.items;
      if (!rowIds.every(id => items?.some(item => item.id === id && item.state === 'failed')))
        return { status: 'invalid_request' };
      return completeItems(batchId, rowIds);
    },
    async progress(_containerId, batchId) {
      const batch = batches.get(batchId);
      if (!batch) return { state: 'finished', inFlightCount: 0, items: [] };
      return {
        state: batch.state,
        inFlightCount: batch.items.filter(i => i.state === 'running').length,
        items: [...batch.items],
      };
    },
    async stop(_containerId, batchId) {
      const batch = batches.get(batchId);
      if (!batch) return;
      completeItems(
        batchId,
        batch.items.filter(i => i.state === 'running').map(i => i.id)
      );
      batch.items = batch.items.map(item =>
        item.state === 'queued' ? { id: item.id, state: 'not_started' } : item
      );
      batch.state = 'stopped';
    },
    async cancelItem(_containerId, batchId, rowId) {
      const batch = batches.get(batchId);
      if (!batch) return;
      batch.items = batch.items.map(item =>
        item.id === rowId ? { id: item.id, state: 'failed', reason: 'cancelled' } : item
      );
    },
    async release(_containerId, batchId) {
      batches.delete(batchId);
    },
    async stale(target) {
      const map = staleByCol.get(target.columnId);
      const total = options.getRowCount();
      const end = Math.min(total, target.offset + target.limit);
      const rows: { rowId: string; inputsChanged: boolean; settingsChanged: boolean }[] = [];
      if (map) {
        for (let i = target.offset; i < end; i += 1) {
          const rowId = `r${i}`;
          const info = map.get(rowId);
          if (info) {
            rows.push({
              rowId,
              inputsChanged: info.inputsChanged,
              settingsChanged: info.settingsChanged,
            });
          }
        }
      }
      return { rows, nextOffset: end < total ? end : null };
    },
  };

  function markInputColumnEdited(rowId: string, editedColumnId: string): void {
    for (const col of options.getColumns()) {
      const settings = settingsByCol.get(col.id)?.settings ?? col.generation?.settings;
      if (!settings) continue;
      const depends =
        settings.inputColumnIds.includes(editedColumnId) ||
        (settings.kind === 'image' && settings.referenceColumnId === editedColumnId);
      if (!depends) continue;
      let colMap = staleByCol.get(col.id);
      if (!colMap) {
        colMap = new Map();
        staleByCol.set(col.id, colMap);
      }
      colMap.set(rowId, { inputsChanged: true, settingsChanged: false });
    }
  }

  return { port, markInputColumnEdited };
}

export function createDevGenerationPort(options: DevGenerationPortOptions): BaseGenerationOperations {
  return createDevGenerationController(options).port;
}
