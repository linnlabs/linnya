import type { BaseRowChange } from '../../../shared/definitions/rowWindow';
import { Logger } from '@plugin/backend/workspaceRuntime';
export function createRowEvents(
  push: (changes: readonly BaseRowChange[], targetsChanged: boolean) => void
) {
  const listeners = new Map<string, Set<(change: BaseRowChange) => void>>();
  const logger = new Logger('BaseRows');
  return {
    subscribe(containerId: string, listener: (change: BaseRowChange) => void) {
      const group = listeners.get(containerId) ?? new Set<(change: BaseRowChange) => void>();
      group.add(listener);
      listeners.set(containerId, group);
      return () => {
        group.delete(listener);
        if (!group.size) listeners.delete(containerId);
      };
    },
    publish(changes: readonly BaseRowChange[], targetsChanged = false) {
      if (!changes.length) return;
      // 每个已提交批次跨进程只推一次。通知失败不能改变已经提交的写入回执。
      try {
        push(changes, targetsChanged);
      } catch (error) {
        logger.error('行已提交，推送失败', { error: String(error) });
      }
      for (const change of changes) {
        for (const notify of listeners.get(change.containerId) ?? []) {
          try {
            notify(change);
          } catch (error) {
            logger.error('行已提交，订阅回调失败', {
              containerId: change.containerId,
              error: String(error),
            });
          }
        }
      }
    },
  };
}
export type RowEvents = ReturnType<typeof createRowEvents>;
