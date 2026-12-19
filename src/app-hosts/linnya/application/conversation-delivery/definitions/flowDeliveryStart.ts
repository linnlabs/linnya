import type { CommandRunPermissionSnapshotV1 } from '@app/schemas/commands';

export type PermissionCeiling = Pick<
  CommandRunPermissionSnapshotV1,
  'permission_level' | 'internal_data_access'
>;

/** 仅限 Host 调用。HTTP options 不接收起轮授权、名额占用或权限上限。 */
export interface FlowDeliveryStart {
  readonly eventIds: readonly string[];
  readonly content: string;
  readonly ceiling?: PermissionCeiling;
  /** 允许由新一轮取代的中断。编号和停下的时间点都对上才取代，用户随后的继续或暂停不受影响。 */
  readonly replaces?: { readonly runId: string; readonly pausedAt: number };
  readonly commitInTransaction: (runId: string) => void;
}
