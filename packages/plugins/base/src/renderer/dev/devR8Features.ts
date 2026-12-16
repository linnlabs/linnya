import { toStoredTaskOptions } from '@plugin/base/shared';
import type { JsonValue } from '@app/schemas';
import type { SemanticSelectOption } from '@app/schemas/semantic-field-values';
import type {
  BaseColumnOperations,
  BaseRecoverableGenerationBatch,
  BaseRowChange,
  BaseRowWindowSource,
  BaseWindowRow,
} from '@plugin/base/shared';
import { shallowRef, type ShallowRef } from 'vue';
import type { BaseGridColumn, BaseGridTableSource } from '../features/grid';
import { createDevGenerationController } from './devGenerationPort';
import { createDevTaskPort } from './devTaskPort';

export interface DevR8FeatureFlags {
  readonly withAi: boolean;
  readonly missingImageModel: boolean;
  readonly withTasks: boolean;
  readonly imageShapeKind?: 'size' | 'aspect_ratio';
  readonly deferredStopDrain?: boolean;
  readonly withRecoveredBatch?: boolean;
}

/**
 * 为开发验收页按需叠加 AI 列假端口、列管理假端口与任务协作假端口，
 * 默认关闭以保证 10 万行表格/画廊基准与原有夹具完全一致。
 */
export function enhanceDevPresetForR8(params: {
  readonly baseTable: BaseGridTableSource;
  readonly baseColumns: readonly BaseGridColumn[];
  readonly totalRows: number;
  readonly flags: DevR8FeatureFlags;
  readonly onColumnsChanged: (next: readonly BaseGridColumn[]) => void;
}): {
  readonly table: BaseGridTableSource;
  readonly columns: readonly BaseGridColumn[];
  readonly recoverableBatches?: ShallowRef<readonly BaseRecoverableGenerationBatch[]>;
  readonly settleGenerationInFlight?: (
    count?: number,
    opts?: { readonly failCount?: number; readonly batchId?: string }
  ) => number;
} {
  const { flags } = params;
  if (!flags.withAi && !flags.withTasks && !flags.missingImageModel) {
    return { table: params.baseTable, columns: params.baseColumns };
  }

  let columns: BaseGridColumn[] = [...params.baseColumns];
  if (flags.withAi) {
    columns = [
      columns[0],
      {
        id: 'c_ai',
        label: 'AI 摘要',
        type: 'text',
        width: 244,
        generation: {
          revision: 1,
          settings: { kind: 'text', inputColumnIds: ['c0'], template: '概括任务要点：{{1}}' },
        },
      },
      {
        id: 'c_ai_img',
        label: 'AI 封面图',
        type: 'image',
        width: 244,
        generation: {
          revision: 1,
          settings: {
            kind: 'image',
            inputColumnIds: ['c0'],
            template: '根据标题绘制概念封面：{{1}}',
            count: 1,
            shape: { kind: 'aspect_ratio', aspectRatio: '16:9' },
          },
        },
      },
      ...columns.slice(1),
    ];
  }

  const aiCellOverrides = new Map<string, { value: JsonValue; batchId: string }>();
  const statusOverrides = new Map<string, { version: number; statusId: string }>();
  const observedRows = new Map<string, BaseWindowRow>();
  const listeners = new Set<(change: BaseRowChange) => void>();

  function emitLocalChange(rowId: string, version: number): void {
    for (const l of listeners) l({ containerId: params.baseTable.containerId, rowId, version });
  }

  const effectiveImageShapeKind: 'size' | 'aspect_ratio' | null = flags.missingImageModel
    ? null
    : (flags.imageShapeKind ?? 'aspect_ratio');

  const recoverableBatches = shallowRef<readonly BaseRecoverableGenerationBatch[]>([]);

  const generationController =
    flags.withAi || flags.missingImageModel
      ? createDevGenerationController({
          getRowCount: () => params.totalRows,
          getRowCells: idx => ({ c0: `第 ${(idx % 6) + 1} 章关键任务 #${idx + 1}` }),
          writeGeneratedCell: (rowId, columnId, value, batchId) => {
            aiCellOverrides.set(`${rowId}:${columnId}`, { value, batchId });
            emitLocalChange(rowId, 2);
          },
          getColumns: () => columns,
          missingImageModel: flags.missingImageModel,
          modelImageShapeKind: effectiveImageShapeKind,
          deferredStopDrain: flags.deferredStopDrain,
          onBatchesChanged: next => {
            recoverableBatches.value = next;
          },
        })
      : undefined;
  const generation = generationController?.port;
  if (flags.withAi && flags.withRecoveredBatch && generationController) {
    generationController.seedRunningBatch('c_ai', {
      completedCount: 4,
      inFlightCount: 3,
      totalRows: Math.min(params.totalRows, 10),
    });
  }

  let optionIdSeq = 0;
  let layoutRevision = params.baseTable.source.layoutTarget?.expectedLayoutRevision ?? 1;
  type StoredOption = Omit<SemanticSelectOption, 'id' | 'category'> & {
    readonly id?: string;
    readonly category?: SemanticSelectOption['category'];
  };
  const assignOptionIds = (options: readonly StoredOption[] | undefined): SemanticSelectOption[] | undefined =>
    options?.map(opt => (opt.id ? { ...opt, id: opt.id } : { ...opt, id: `opt_dev_${++optionIdSeq}` }));

  const columnOperations: BaseColumnOperations = {
    // 批量建列逐列走单列新建，演示页只关心建出来的列，一次只升一次版本的细节由真实后端保证。
    async createMany(request) {
      const created: { columnId: string; name: string }[] = [];
      for (const spec of request.columns) {
        const receipt = await columnOperations.apply({
          ...spec,
          kind: 'create',
          containerId: request.containerId,
          expectedLayoutRevision: request.expectedLayoutRevision,
        });
        if (!receipt.ok) return receipt;
        created.push({ columnId: receipt.result.columnId, name: spec.name });
      }
      return { ok: true, result: { columns: created, revision: layoutRevision } };
    },
    listTags: async () => [{ id: 'tag_dev', name: '演示表' }],
    previewType: async () => ({ ok: false, code: 'unsupported', message: '演示模式暂不预览改型。' }),
    async apply(mutation) {
      if (mutation.kind === 'create') {
        const id = mutation.generation ? `c_ai_${columns.length}` : `c_custom_${columns.length}`;
        const stored = mutation.options ? toStoredTaskOptions(mutation.options) : undefined;
        const assigned = stored && assignOptionIds(stored.options);
        const unclaimable = stored && assigned ? stored.unclaimableOptionIds(assigned) : [];
        const created: BaseGridColumn = {
          id,
          label: mutation.name,
          type: mutation.type,
          ...(mutation.taskRole ? { taskRole: mutation.taskRole } : {}),
          width: mutation.type === 'image' ? 148 : 180,
          ...(assigned ? { options: assigned } : {}),
          ...(unclaimable.length ? { unclaimableOptionIds: unclaimable } : {}),
          ...(mutation.targetTableId ? { targetTableId: mutation.targetTableId } : {}),
          ...(mutation.generation
            ? { generation: { revision: 1, settings: mutation.generation } }
            : {}),
        };
        columns = [...columns, created];
        params.onColumnsChanged(columns);
        return { ok: true, result: { columnId: id, revision: ++layoutRevision, changeId: null } };
      }
      if (mutation.kind === 'rename') {
        columns = columns.map(col =>
          col.id === mutation.columnId ? { ...col, label: mutation.name } : col
        );
        params.onColumnsChanged(columns);
        return {
          ok: true,
          result: { columnId: mutation.columnId, revision: ++layoutRevision, changeId: null },
        };
      }
      if (mutation.kind === 'remove') {
        columns = columns.filter(col => col.id !== mutation.columnId);
        params.onColumnsChanged(columns);
        return {
          ok: true,
          result: { columnId: mutation.columnId, revision: ++layoutRevision, changeId: null },
        };
      }
      if (mutation.kind === 'options') {
        const stored = toStoredTaskOptions(mutation.options);
        const assigned = assignOptionIds(stored.options) ?? [];
        const unclaimable = stored.unclaimableOptionIds(assigned);
        columns = columns.map(col => {
          if (col.id !== mutation.columnId) return col;
          const next: { -readonly [Key in keyof BaseGridColumn]: BaseGridColumn[Key] } = {
            ...col,
            options: assigned,
          };
          if (unclaimable.length) next.unclaimableOptionIds = unclaimable;
          else delete next.unclaimableOptionIds;
          return next;
        });
        params.onColumnsChanged(columns);
        return {
          ok: true,
          result: { columnId: mutation.columnId, revision: ++layoutRevision, changeId: null },
        };
      }
      if (mutation.kind === 'display') {
        columns = columns.map(col =>
          col.id === mutation.columnId ? { ...col, choiceDisplay: mutation.choiceDisplay } : col
        );
        params.onColumnsChanged(columns);
        return {
          ok: true,
          result: { columnId: mutation.columnId, revision: ++layoutRevision, changeId: null },
        };
      }
      return { ok: true, result: { columnId: 'c0', revision: ++layoutRevision, changeId: null } };
    },
  };

  const orig = params.baseTable.source;

  const tasks = flags.withTasks
    ? createDevTaskPort({
        writeStatusCell: async (rowId, statusId) => {
          const prevVer = statusOverrides.get(rowId)?.version ?? 1;
          const res = await orig.writeCell({
            containerId: params.baseTable.containerId,
            rowId,
            columnId: 'c2',
            expectedVersion: prevVer,
            value: statusId,
          });
          const nextVer = res.ok ? res.result.version : prevVer + 1;
          statusOverrides.set(rowId, { version: nextVer, statusId });
          emitLocalChange(rowId, nextVer);
          return nextVer;
        },
      })
    : undefined;

  const wrappedOperations =
    orig.operations && tasks
      ? {
          ...orig.operations,
          async writeCells(
            req: Parameters<NonNullable<BaseRowWindowSource['operations']>['writeCells']>[0]
          ) {
            const blocked = req.cells.find(cell => {
              if (cell.columnId !== 'c2' || cell.value === 'st_doing') return false;
              const snapshot = observedRows.get(cell.rowId);
              if (!snapshot || snapshot.cells.c2 !== 'st_doing') return false;
              return Boolean(tasks.getRowState(snapshot)?.claimantLabel);
            });
            if (blocked) {
              return {
                ok: false as const,
                code: 'user_interface_required',
                message: '对话正在做这条任务，请在状态格中确认改状态。',
                cells: req.cells.map(c => ({
                  rowId: c.rowId,
                  columnId: c.columnId,
                  code:
                    c.rowId === blocked.rowId && c.columnId === 'c2'
                      ? 'user_interface_required'
                      : 'rolled_back',
                })),
              };
            }
            return orig.operations!.writeCells(req);
          },
        }
      : orig.operations;

  const wrappedSource: BaseRowWindowSource = {
    ...orig,
    operations: wrappedOperations,
    generation,
    columnOperations,
    subscribe(containerId, listener) {
      listeners.add(listener);
      const unsub = orig.subscribe(containerId, listener);
      return () => {
        listeners.delete(listener);
        unsub();
      };
    },
    async writeCell(req) {
      const res = await orig.writeCell(req);
      if (res.ok) {
        generationController?.markInputColumnEdited(req.rowId, req.columnId);
      }
      return res;
    },
    async readWindow(req) {
      const page = await orig.readWindow(req);
      const rows: BaseWindowRow[] = page.rows.map(row => {
        const nextCells: Record<string, JsonValue | undefined> = { ...row.cells };
        const nextSources = { ...(row.sources ?? {}) };
        if (flags.withAi && req.columnIds.includes('c_ai')) {
          const override = aiCellOverrides.get(`${row.rowId}:c_ai`);
          if (override) {
            nextCells.c_ai = override.value;
            nextSources.c_ai = {
              kind: 'generation',
              batchId: override.batchId,
              settingsRevision: 1,
              inputRevision: 1,
              modelId: 'linnya-writer',
            };
          } else if (row.rowId === 'r0') {
            nextCells.c_ai = '第 3 章关键帧审校要点摘要';
            nextSources.c_ai = {
              kind: 'generation',
              batchId: 'seed_batch',
              settingsRevision: 1,
              inputRevision: 1,
              modelId: 'linnya-writer',
            };
          } else if (row.rowId === 'r1') {
            nextCells.c_ai = '第 2 章分镜节奏与配乐要点';
            nextSources.c_ai = {
              kind: 'generation',
              batchId: 'seed_batch',
              settingsRevision: 1,
              inputRevision: 1,
              modelId: 'linnya-writer',
            };
          } else if (row.rowId === 'r3') {
            nextCells.c_ai = '人工定稿：核心镜头按 2.39:1 出图';
            nextSources.c_ai = { kind: 'user' };
          } else {
            nextCells.c_ai = null;
            nextSources.c_ai = null;
          }
        }
        const statusOvr = statusOverrides.get(row.rowId);
        if (statusOvr) {
          nextCells.c2 = statusOvr.statusId;
        }
        const projected: BaseWindowRow = {
          ...row,
          version: statusOvr ? statusOvr.version : row.version,
          cells: nextCells,
          sources: nextSources,
        };
        observedRows.set(row.rowId, projected);
        return projected;
      });
      return { ...page, rows };
    },
  };

  const table: BaseGridTableSource = {
    ...params.baseTable,
    source: wrappedSource,
    columnIds: columns.map(c => c.id),
    ...(flags.withAi || flags.missingImageModel
      ? {
          generationAvailability: flags.missingImageModel
            ? {
                image: null,
                imageModelUnavailableReason:
                  '尚未配置图片生成模型，请先在模型设置中启用或添加可用的图片模型。',
              }
            : {
                image: { shape: effectiveImageShapeKind ?? 'aspect_ratio' },
                imageModelUnavailableReason: null,
              },
        }
      : {}),
    ...(tasks ? { tasks } : {}),
  };

  return {
    table,
    columns,
    ...(generationController
      ? {
          recoverableBatches,
          settleGenerationInFlight: generationController.settleInFlight,
        }
      : {}),
  };
}
