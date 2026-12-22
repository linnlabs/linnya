import { toStoredTaskOptions } from '@plugin/base/shared';
import type {
  BaseChoiceDisplay,
  BaseColumnCreateSpec,
  BaseColumnFormat,
  BaseColumnMutation,
  BaseColumnOperations,
  BaseColumnOption,
  BaseColumnPlacement,
  BaseColumnPreview,
  BaseColumnRole,
  BaseColumnTypeId,
} from '@plugin/base/shared';
import type { SemanticSelectOption } from '@app/schemas/semantic-field-values';

export type DevColumnChangeEvent =
  | {
      readonly kind: 'create';
      readonly columnId: string;
      readonly name: string;
      readonly type: BaseColumnTypeId;
      readonly taskRole?: BaseColumnRole;
      readonly options?: readonly BaseColumnOption[];
      readonly unclaimableOptionIds?: readonly string[];
      readonly targetTableId?: string;
      readonly settings?: BaseColumnFormat;
      readonly placement?: BaseColumnPlacement;
    }
  | { readonly kind: 'rename'; readonly columnId: string; readonly name: string }
  | { readonly kind: 'remove'; readonly columnId: string }
  | {
      readonly kind: 'options';
      readonly columnId: string;
      readonly options: readonly BaseColumnOption[];
      readonly unclaimableOptionIds?: readonly string[];
    }
  | {
      readonly kind: 'changeType';
      readonly columnId: string;
      readonly type: BaseColumnTypeId;
      /** 改成任务列时的用途；改回普通列时没有。 */
      readonly taskRole?: BaseColumnRole;
      /** 改成关联时选的表；不限目标或改成别的类型时没有。 */
      readonly targetTableId?: string;
    }
  | { readonly kind: 'display'; readonly columnId: string; readonly choiceDisplay: BaseChoiceDisplay }
  | { readonly kind: 'format'; readonly columnId: string; readonly settings: BaseColumnFormat }
  | { readonly kind: 'undo'; readonly changeId: string };

export interface DevColumnOpsDeps {
  readonly containerId: string;
  readonly initialRows: number;
  readonly columnIds: readonly string[];
  readonly columnIndex: ReadonlyMap<string, number>;
  readonly stalePreviewOnce?: boolean;
  readonly getLayoutRevision: () => number;
  readonly bumpLayoutRevision: () => number;
  readonly sampleValueForColumn: (columnId: string) => string;
  readonly onColumnChange?: (change: DevColumnChangeEvent) => void;
}

export function createDevColumnOperations(deps: DevColumnOpsDeps): BaseColumnOperations {
  let columnDefRevision = 1;
  let columnChangeSeq = 0;
  let optionIdSeq = 0;
  let createdColSeq = 0;
  let forceStaleOnce = Boolean(deps.stalePreviewOnce);
  type StoredOption = Omit<SemanticSelectOption, 'id' | 'category'> & {
    readonly id?: string;
    readonly category?: SemanticSelectOption['category'];
  };
  const assignOptionIds = (options: readonly StoredOption[] | undefined): SemanticSelectOption[] | undefined =>
    options?.map(opt => (opt.id ? { ...opt, id: opt.id } : { ...opt, id: `opt_dev_${++optionIdSeq}` }));

  /** 单列新建和批量建列共用：合成数据也按任务用途记下待分诊标记，开发页能看到任务列的样子。 */
  function createColumn(spec: BaseColumnCreateSpec): string {
    createdColSeq += 1;
    const columnId = `c_dev_${createdColSeq}`;
    const stored = spec.options && toStoredTaskOptions(spec.options);
    const assignedOptions = stored && assignOptionIds(stored.options);
    const unclaimable = stored && assignedOptions ? stored.unclaimableOptionIds(assignedOptions) : [];
    deps.onColumnChange?.({
      kind: 'create',
      columnId,
      name: spec.name,
      type: spec.type,
      ...(spec.taskRole ? { taskRole: spec.taskRole } : {}),
      ...(assignedOptions ? { options: assignedOptions } : {}),
      ...(unclaimable.length ? { unclaimableOptionIds: unclaimable } : {}),
      ...(spec.settings ? { settings: spec.settings } : {}),
      ...(spec.targetTableId ? { targetTableId: spec.targetTableId } : {}),
      ...(spec.placement ? { placement: spec.placement } : {}),
    });
    return columnId;
  }

  return {
    async createMany(request) {
      if (request.containerId !== deps.containerId) {
        return { ok: false, code: 'not_found', message: '找不到目标数据容器。' };
      }
      if (request.expectedLayoutRevision !== deps.getLayoutRevision()) {
        return { ok: false, code: 'version_conflict', message: '视图布局已变更，请刷新后重试。' };
      }
      const columns = request.columns.map(spec => ({ columnId: createColumn(spec), name: spec.name }));
      return { ok: true, result: { columns, revision: deps.bumpLayoutRevision() } };
    },
    async listTags(id) {
      if (id !== deps.containerId) throw new RangeError('找不到合成数据容器。');
      return [{ id: 'tag_dev', name: '开发标签' }];
    },
    async previewType(request) {
      if (request.containerId !== deps.containerId || !deps.columnIndex.has(request.columnId)) {
        return { ok: false, code: 'field_not_available', message: '找不到目标列。' };
      }
      const affected = Math.min(deps.initialRows, 12);
      const cleared = request.type === 'number' ? Math.min(affected, 3) : 0;
      const sample = deps.sampleValueForColumn(request.columnId);
      const preview: BaseColumnPreview = {
        expectedLayoutRevision: deps.getLayoutRevision(),
        definitionRevision: columnDefRevision,
        impactKey: `${request.columnId}:${request.type}:r${columnDefRevision}`,
        type: request.type,
        ...(request.taskRole ? { taskRole: request.taskRole } : {}),
        affected,
        cleared,
        samples:
          affected > 0
            ? [{ object: { kind: 'record', id: 'r0' }, from: sample, to: cleared > 0 ? null : sample }]
            : [],
      };
      return { ok: true, result: preview };
    },
    async apply(request: BaseColumnMutation) {
      if (request.containerId !== deps.containerId) {
        return { ok: false, code: 'not_found', message: '找不到目标数据容器。' };
      }
      if (request.expectedLayoutRevision !== deps.getLayoutRevision()) {
        return {
          ok: false,
          code: request.kind === 'confirm' ? 'preview_stale' : 'version_conflict',
          message:
            request.kind === 'confirm'
              ? '表布局已变化，请重新预览。'
              : '视图布局已变更，请刷新后重试。',
        };
      }
      if (request.kind === 'duplicate') {
        // 合成网格没有字段存储事务，不能交付现有列 ID 作为复制成功的回执。
        return { ok: false, code: 'unavailable', message: '请在工作区文档中复制列。' };
      }
      if (request.kind === 'confirm') {
        if (forceStaleOnce) {
          forceStaleOnce = false;
          columnDefRevision += 1;
          return { ok: false, code: 'preview_stale', message: '表布局已变化，请重新预览。' };
        }
        // 与真实后端同一条规则：改成关联必须二选一，其他类型不能带目标。
        const choseTarget = Boolean(request.targetTableId) !== Boolean(request.anyTarget);
        if (request.type === 'relation' ? !choseTarget : request.targetTableId || request.anyTarget) {
          return { ok: false, code: 'invalid_definition', message: '请选择要关联的表，或选不限目标（项目里的文档和记录）。' };
        }
        const expectedImpact = `${request.columnId}:${request.type}:r${columnDefRevision}`;
        if (
          request.confirmation.definitionRevision !== columnDefRevision ||
          request.confirmation.impactKey !== expectedImpact ||
          request.confirmation.type !== request.type
        ) {
          return { ok: false, code: 'preview_stale', message: '预览已过期，请重新预览。' };
        }
        columnDefRevision += 1;
        const revision = deps.bumpLayoutRevision();
        columnChangeSeq += 1;
        const changeId = `dev_chg_${columnChangeSeq}`;
        deps.onColumnChange?.({
          kind: 'changeType',
          columnId: request.columnId,
          type: request.type,
          ...(request.taskRole ? { taskRole: request.taskRole } : {}),
          ...(request.targetTableId ? { targetTableId: request.targetTableId } : {}),
        });
        return {
          ok: true,
          result: {
            columnId: request.columnId,
            revision,
            changeId,
            // 合成数据没有共享字段，改型后只剩类型和任务用途，不带格式和选项。
            column: {
              columnId: request.columnId,
              type: request.type,
              ...(request.taskRole ? { taskRole: request.taskRole } : {}),
            },
          },
        };
      }
      if (request.kind === 'undo') {
        const revision = deps.bumpLayoutRevision();
        deps.onColumnChange?.({ kind: 'undo', changeId: request.changeId });
        return {
          ok: true,
          result: { columnId: deps.columnIds[0] ?? 'c0', revision, changeId: null },
        };
      }
      if (request.kind === 'create') {
        const revision = deps.bumpLayoutRevision();
        const columnId = createColumn(request);
        return { ok: true, result: { columnId, revision, changeId: null } };
      }
      if (!deps.columnIndex.has(request.columnId)) {
        return { ok: false, code: 'field_not_available', message: '找不到目标列。' };
      }
      if (request.kind === 'display') {
        const revision = deps.bumpLayoutRevision();
        deps.onColumnChange?.({
          kind: 'display',
          columnId: request.columnId,
          choiceDisplay: request.choiceDisplay,
        });
        return { ok: true, result: { columnId: request.columnId, revision, changeId: null } };
      }
      if (request.kind === 'format') {
        const revision = deps.bumpLayoutRevision();
        deps.onColumnChange?.({
          kind: 'format',
          columnId: request.columnId,
          settings: request.settings,
        });
        return { ok: true, result: { columnId: request.columnId, revision, changeId: null } };
      }
      const revision = deps.bumpLayoutRevision();
      columnChangeSeq += 1;
      const changeId = `dev_chg_${columnChangeSeq}`;
      if (request.kind === 'rename') {
        deps.onColumnChange?.({ kind: 'rename', columnId: request.columnId, name: request.name });
      } else if (request.kind === 'remove') {
        deps.onColumnChange?.({ kind: 'remove', columnId: request.columnId });
      } else if (request.kind === 'options') {
        const stored = request.options && toStoredTaskOptions(request.options);
        const assigned = assignOptionIds(stored?.options) ?? [];
        const unclaimable = stored ? stored.unclaimableOptionIds(assigned) : [];
        deps.onColumnChange?.({
          kind: 'options',
          columnId: request.columnId,
          options: assigned,
          ...(unclaimable.length ? { unclaimableOptionIds: unclaimable } : {}),
        });
      }
      return { ok: true, result: { columnId: request.columnId, revision, changeId } };
    },
  };
}
