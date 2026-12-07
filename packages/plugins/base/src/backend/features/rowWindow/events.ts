import type { BaseRowChange } from '../../../shared/definitions/rowWindow';
import { Logger } from '@plugin/backend/workspaceRuntime';
export function createRowEvents(push: (change: BaseRowChange) => void) {
  const listeners = new Map<string, Set<(change: BaseRowChange) => void>>();
  const logger = new Logger('BaseRows');
  return {
    subscribe(containerId: string, listener: (change: BaseRowChange) => void) {
      const group = listeners.get(containerId) ?? new Set();
      group.add(listener);
      listeners.set(containerId, group);
      return () => {
        group.delete(listener);
        if (!group.size) listeners.delete(containerId);
      };
    },
    publish(change: BaseRowChange) {
      // 数据已经提交，一个订阅者失败不能把成功写入变成可重试的失败回执。
      for (const notify of [push, ...(listeners.get(change.containerId) ?? [])]) {
        try {
          notify(change);
        } catch (error) {
          logger.error('行已提交，发送变更通知失败', {
            containerId: change.containerId,
            error: String(error),
          });
        }
      }
    },
  };
}
export type RowEvents = ReturnType<typeof createRowEvents>;
