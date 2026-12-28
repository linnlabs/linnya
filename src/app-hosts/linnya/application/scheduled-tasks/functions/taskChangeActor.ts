import { compareCommandPermissionLevels } from '@app/schemas';
import { ScheduledTaskPermissionError } from '../definitions/scheduledTaskPermissionError';
import type { ScheduledTaskRecord, TaskChangeActor } from '../definitions/scheduledTaskStore';

const ABOVE_CONVERSATION = 'permission_above_conversation: Set the higher permission level in the Scheduled Tasks view.';
const ABOVE_STANDARD = 'permission_above_standard: Callers outside Linnya can use standard at most. Only the user can set a higher level, in the Scheduled tasks view of Linnya.';

/** 外部调用方最高用到“标准”。它的命令没有用户逐条批准，来源对话开到完全访问也一样。 */
export function createTaskChangeActor(input: TaskChangeActor): TaskChangeActor {
  return input.external && compareCommandPermissionLevels(input.permission, 'standard') > 0
    ? { ...input, permission: 'standard' }
    : input;
}

export function assertPermissionWithinActor(level: ScheduledTaskRecord['permission_level'], actor: TaskChangeActor | undefined): void {
  if (!actor || compareCommandPermissionLevels(level, actor.permission) <= 0) return;
  throw new ScheduledTaskPermissionError(actor.external && actor.permission === 'standard' ? ABOVE_STANDARD : ABOVE_CONVERSATION);
}

/** 到点会执行的内容变了、权限放宽了或新开启了目录监听。名称、时间、补跑方式或关闭监听不算。 */
export function changesTaskWork(
  task: ScheduledTaskRecord,
  next: Partial<Pick<ScheduledTaskRecord, 'command' | 'prompt' | 'agent' | 'model_config_id' | 'permission_level' | 'watch_folder'>>,
): boolean {
  return (next.command !== undefined && JSON.stringify(next.command) !== JSON.stringify(task.command))
    || (next.prompt !== undefined && next.prompt !== task.prompt)
    || (next.agent !== undefined && next.agent !== task.agent)
    || (next.model_config_id !== undefined && next.model_config_id !== task.model_config_id)
    || (next.permission_level !== undefined && compareCommandPermissionLevels(next.permission_level, task.permission_level) > 0)
    || (next.watch_folder === true && !task.watch_folder);
}
