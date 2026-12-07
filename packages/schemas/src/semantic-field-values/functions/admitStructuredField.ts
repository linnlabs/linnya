import { previewSchedule } from '../../scheduled-tasks/functions/scheduleTime';
import {
  SemanticLayerError,
  type SemanticFieldStorageType,
  type SemanticValue,
} from '../definitions/semanticFieldValue';

export function validateRelationTag(
  type: SemanticFieldStorageType,
  tagId: string | undefined,
  exists: (id: string) => boolean
) {
  if (tagId !== undefined && (type !== 'object_refs' || !exists(tagId)))
    throw new SemanticLayerError('invalid_definition', '目标标签必须是关系字段所引用的活动标签');
}

export function validateRoleBindings(
  namespace: string,
  roles: Readonly<Record<string, string>>,
  fields: ReadonlySet<string>
) {
  if (!namespace.trim()) throw new SemanticLayerError('invalid_definition', '绑定需要插件命名空间');
  for (const [role, id] of Object.entries(roles)) {
    if (!role.trim() || !fields.has(id))
      throw new SemanticLayerError('field_not_available', '角色绑定需要当前标签的字段', {
        role,
        id,
      });
  }
}

/** 下一次由时间表和宿主时钟确定，历史恢复才沿用快照中的具体时刻。 */
export function scheduleSemanticValue(value: SemanticValue | undefined, now: number) {
  if (!value || typeof value !== 'object' || !('kind' in value) || value.kind !== 'schedule')
    return value;
  if (!value.schedule) return { ...value, nextAt: null };
  const result = previewSchedule(
    value.schedule,
    now,
    Intl.DateTimeFormat().resolvedOptions().timeZone
  );
  if (!result.ok)
    throw new SemanticLayerError('invalid_value', result.message, { reason: result.code });
  return { ...value, nextAt: result.next_runs[0] };
}
