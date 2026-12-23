import { ref, shallowRef } from 'vue';
import type { CustomAgent } from '@app/schemas/custom-agents';
import { customAgentsClient } from '../adapters/customAgentsClient';
import type { CustomAgentMessageResolver } from '../definitions/customAgentMessages';
import { resolveCustomAgentFailureMessage } from '../functions/customAgentErrors';
import type { CustomAgentEditorClientPort } from './customAgentEditorFlow';

export interface CustomAgentDeleteTarget {
  readonly id: string;
  readonly name: string;
}

export interface CustomAgentDeleteFlowDeps {
  readonly client?: Pick<CustomAgentEditorClientPort, 'delete' | 'restoreDeleted'>;
  readonly message: CustomAgentMessageResolver;
  readonly showNotice: (
    text: string,
    type: 'info' | 'error',
    options?: { readonly action?: { readonly label: string; readonly onClick: () => void } },
  ) => number | undefined;
  readonly hideNotice: (id: number) => void;
  readonly onDeleted: (agentId: string) => void;
  readonly onRestored: (agent: CustomAgent) => void;
  readonly refreshList: () => Promise<void> | void;
}

/**
 * 管理 Agent 的删除确认、删除执行与撤销恢复流程；可不挂载组件直接实例化与单测。
 */
export function useCustomAgentDeleteFlow(deps: CustomAgentDeleteFlowDeps) {
  const client = deps.client ?? customAgentsClient;

  const deleteTarget = shallowRef<CustomAgentDeleteTarget | null>(null);
  const deletingAgentId = ref<string | null>(null);

  function requestDelete(target: CustomAgentDeleteTarget): void {
    deleteTarget.value = target;
  }

  function cancelDelete(): void {
    deleteTarget.value = null;
  }

  async function undoDelete(agentId: string, name: string, notificationId: number | undefined): Promise<void> {
    if (notificationId !== undefined) deps.hideNotice(notificationId);
    try {
      const result = await client.restoreDeleted({ id: agentId });
      if (result.status === 'ok') {
        deps.onRestored(result.agent);
        void deps.refreshList();
        return;
      }
      if (result.code === 'name_conflict') {
        deps.showNotice(deps.message('customAgents.delete.undoNameConflict', { name }), 'error');
        return;
      }
      if (result.code === 'not_deleted') {
        void deps.refreshList();
        return;
      }
      deps.showNotice(resolveCustomAgentFailureMessage(result, deps.message), 'error');
    } catch (error: unknown) {
      console.warn('[custom-agents] 撤销删除失败', error);
      deps.showNotice(deps.message('customAgents.error.actionFailed'), 'error');
    }
  }

  async function confirmDelete(): Promise<void> {
    const target = deleteTarget.value;
    if (!target) return;
    deleteTarget.value = null;
    deletingAgentId.value = target.id;
    try {
      const result = await client.delete({ id: target.id });
      if (result.status === 'ok') {
        deps.onDeleted(target.id);
        void deps.refreshList();
        let noticeId: number | undefined;
        noticeId = deps.showNotice(
          deps.message('customAgents.delete.deleted', { name: target.name }),
          'info',
          {
            action: {
              label: deps.message('customAgents.delete.undo'),
              onClick: () => void undoDelete(target.id, target.name, noticeId),
            },
          },
        );
        return;
      }
      deps.showNotice(resolveCustomAgentFailureMessage(result, deps.message), 'error');
    } catch (error: unknown) {
      console.warn('[custom-agents] 删除 Agent 失败', error);
      deps.showNotice(deps.message('customAgents.error.actionFailed'), 'error');
    } finally {
      if (deletingAgentId.value === target.id) deletingAgentId.value = null;
    }
  }

  return {
    deleteTarget,
    deletingAgentId,
    requestDelete,
    cancelDelete,
    confirmDelete,
  };
}
