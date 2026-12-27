import type { CommandPermissionSettingsPort } from 'src/domains/commands/ports';
import type {
  CommandAgentRunId,
  CommandPermissionLevel,
  ConversationCommandPermissionSelection,
} from '@app/schemas/commands';
import {
  applyCommandRunPermissionCap,
  snapshotCommandPermissionSettingsForRun,
  type CommandRunPermissionContext,
} from 'src/domains/commands/features/permission-settings';

const runPermissionBindings = new WeakMap<object, CommandRunPermissionContext>();

function freezeContext(context: CommandRunPermissionContext): CommandRunPermissionContext {
  if (context.status === 'available') {
    Object.freeze(context.snapshot);
  }
  return Object.freeze(context);
}

/**
 * 同一 RunHandle 会跨 awaiting_user/resume 存活，因此用 owner identity 绑定首次快照。
 * resume 若找不到旧绑定必须失败关闭；重新读取全局设置会让同一逻辑 run 中途提权。
 */
export function resolveCommandRunPermissionContext(input: {
  readonly runOwner: object;
  readonly executionKind: 'start' | 'resume' | 'continue';
  readonly rootAgentRunId: CommandAgentRunId;
  readonly settingsPort: CommandPermissionSettingsPort;
  readonly readConversation?: () => ConversationCommandPermissionSelection;
  /** 当前 Agent 的权限上限；在首次绑定快照前应用，绑定与执行看到同一个值。 */
  readonly permissionCap?: CommandPermissionLevel;
  readonly now?: () => number;
}): CommandRunPermissionContext {
  const existing = runPermissionBindings.get(input.runOwner);
  if (existing) {
    return existing;
  }

  if (input.executionKind !== 'start') {
    const unavailable = freezeContext({
      status: 'unavailable',
      code: 'permission_settings_unavailable',
      reason: 'run_snapshot_missing',
    });
    runPermissionBindings.set(input.runOwner, unavailable);
    return unavailable;
  }

  const context = freezeContext(
    applyCommandRunPermissionCap(
      snapshotCommandPermissionSettingsForRun({
        port: input.settingsPort,
        readConversation: input.readConversation,
        rootAgentRunId: input.rootAgentRunId,
        now: input.now,
      }),
      input.permissionCap,
    )
  );
  runPermissionBindings.set(input.runOwner, context);
  return context;
}
