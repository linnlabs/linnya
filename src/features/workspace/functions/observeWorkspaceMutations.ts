import type { WorkspaceMutationEvent } from '@app/schemas';

/**
 * 工作区变化原本只发给界面。后端也有要跟着变化做的事（评论被删掉时停下正在处理它的运行），
 * 在进程唯一的发布端口上接一路出来：事件不变，发布方也不用知道谁在听。
 */
export function observeWorkspaceMutations(publish: (event: WorkspaceMutationEvent) => void) {
  const listeners = new Set<(event: WorkspaceMutationEvent) => void>();
  return {
    publish(event: WorkspaceMutationEvent): void {
      publish(event);
      for (const listener of listeners) listener(event);
    },
    subscribe(listener: (event: WorkspaceMutationEvent) => void): () => void {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
}

export type SubscribeWorkspaceMutations = ReturnType<typeof observeWorkspaceMutations>['subscribe'];
