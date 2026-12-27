import {
  compareCommandPermissionLevels,
  type CommandPermissionLevel,
} from '@app/schemas/commands';
import type { CommandRunPermissionContext } from '../definitions/commandPermissionSettings';

/**
 * 把 Agent 的权限上限应用到本次运行已冻结的权限上，只降不升。
 * 不改 snapshot.source：它说明基础档位来自全局设置还是对话设置，数据库对该列有取值约束，
 * Agent 上限不另造新来源。调用方只在首次确定运行档位时应用一次，恢复沿用冻结快照不重算。
 */
export function applyCommandRunPermissionCap(
  context: CommandRunPermissionContext,
  cap: CommandPermissionLevel | undefined,
): CommandRunPermissionContext {
  if (context.status === 'unavailable' || cap === undefined) return context;
  if (compareCommandPermissionLevels(context.snapshot.permission_level, cap) <= 0) return context;
  return {
    ...context,
    snapshot: {
      ...context.snapshot,
      permission_level: cap,
    },
  };
}
