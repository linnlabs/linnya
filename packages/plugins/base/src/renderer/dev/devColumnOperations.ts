import type {
  BaseChoiceDisplay,
  BaseColumnFormat,
  BaseColumnMutation,
  BaseColumnOperations,
  BaseColumnOption,
  BaseColumnPlacement,
  BaseColumnPreview,
  BaseColumnTypeId,
} from '@plugin/base/shared';

export type DevColumnChangeEvent =
  | {
      readonly kind: 'create';
      readonly columnId: string;
      readonly name: string;
      readonly type: BaseColumnTypeId;
      readonly options?: readonly BaseColumnOption[];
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
    }
  | {
      readonly kind: 'changeType';
      readonly columnId: string;
      readonly type: BaseColumnTypeId;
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
  const roleBindings = new Map<string, string>();
  const assignOptionIds = (options: readonly BaseColumnOption[] | undefined) =>
    options?.map(opt => (opt.id ? opt : { ...opt, id: `opt_dev_${++optionIdSeq}` }));

  return {
    async readRoles(request) {
      if (request.containerId !== deps.containerId) {
        return { ok: false, code: 'not_found', message: '找不到目标数据容器。' };
      }
      return { ok: true, result: Object.fromEntries(roleBindings) };
    },
    async setRoles(request) {
      if (request.containerId !== deps.containerId) {
        return { ok: false, code: 'not_found', message: '找不到目标数据容器。' };
      }
      if (request.expectedLayoutRevision !== deps.getLayoutRevision()) {
        return { ok: false, code: 'version_conflict', message: '视图布局已变更，请刷新后重试。' };
      }
      for (const [role, fieldId] of Object.entries(request.roles)) {
        if (fieldId === null) roleBindings.delete(role);
        else if (typeof fieldId === 'string') roleBindings.set(role, fieldId);
      }
      const revision = deps.bumpLayoutRevision();
      return { ok: true, result: { revision, roles: Object.fromEntries(roleBindings) } };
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
          ...(request.targetTableId ? { targetTableId: request.targetTableId } : {}),
        });
        return { ok: true, result: { columnId: request.columnId, revision, changeId } };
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
        createdColSeq += 1;
        const columnId = `c_dev_${createdColSeq}`;
        const assignedOptions = assignOptionIds(request.options);
        deps.onColumnChange?.({
          kind: 'create',
          columnId,
          name: request.name,
          type: request.type,
          ...(assignedOptions ? { options: assignedOptions } : {}),
          ...(request.settings ? { settings: request.settings } : {}),
          ...(request.targetTableId ? { targetTableId: request.targetTableId } : {}),
          ...(request.placement ? { placement: request.placement } : {}),
        });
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
        deps.onColumnChange?.({
          kind: 'options',
          columnId: request.columnId,
          options: assignOptionIds(request.options) ?? [],
        });
      }
      return { ok: true, result: { columnId: request.columnId, revision, changeId } };
    },
  };
}
