import { compareCommandPermissionLevels } from '@app/schemas/commands';
import type { RunDescriptor } from '../../run-resumption';
import type { PermissionCeiling } from '../definitions/flowDeliveryStart';

export function intersectPermissions(
  a: PermissionCeiling,
  b: PermissionCeiling
): PermissionCeiling {
  return {
    permission_level:
      compareCommandPermissionLevels(a.permission_level, b.permission_level) <= 0
        ? a.permission_level
        : b.permission_level,
    internal_data_access: a.internal_data_access === 'allowed' ? b.internal_data_access : 'denied',
  };
}

/** 同批每份派单和代答都能收紧上限。没有新派单时还要保留原派单的限制。 */
export function batchPermissionCeiling(
  batch: readonly { ceiling?: PermissionCeiling }[],
  previousDispatch?: PermissionCeiling
) {
  return batch.reduce<PermissionCeiling | undefined>((limit, { ceiling }) => {
    if (!ceiling) return limit;
    return limit ? intersectPermissions(limit, ceiling) : ceiling;
  }, previousDispatch);
}

export function restrictDeliveryPermission(
  permission: RunDescriptor['commandPermission'],
  ceiling?: PermissionCeiling
) {
  if (!ceiling) return permission;
  if (permission.status !== 'available')
    throw new Error('Cannot verify the receiving conversation permissions.');
  return {
    ...permission,
    snapshot: { ...permission.snapshot, ...intersectPermissions(permission.snapshot, ceiling) },
  };
}

/** 正在执行的策略已冻结，不能为了插话降档。留到能按上限启动的下一轮。 */
export function permitsDelivery(
  permission: RunDescriptor['commandPermission'],
  ceiling: PermissionCeiling
): boolean {
  return (
    permission.status === 'available' &&
    compareCommandPermissionLevels(
      permission.snapshot.permission_level,
      ceiling.permission_level
    ) <= 0 &&
    (permission.snapshot.internal_data_access === 'denied' ||
      ceiling.internal_data_access === 'allowed')
  );
}
