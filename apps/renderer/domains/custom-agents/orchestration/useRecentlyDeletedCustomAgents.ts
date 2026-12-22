import { getCurrentScope, onScopeDispose, ref, shallowRef, watch } from 'vue';
import {
  CUSTOM_AGENT_NAME_MAX_LENGTH,
  type CustomAgent,
} from '@app/schemas/custom-agents';
import type {
  CustomAgentListDeletedResult,
  CustomAgentMutationResult,
  CustomAgentRestoreDeletedRequest,
} from '@app/schemas/custom-agent-requests';
import { customAgentsClient } from '../adapters/customAgentsClient';
import type { CustomAgentMessageResolver } from '../definitions/customAgentMessages';
import { buildRenameRestoreSuggestion } from '../functions/customAgentDuplicate';
import { resolveCustomAgentFailureMessage } from '../functions/customAgentErrors';
import { computeDeletedAgentRetention } from '../functions/customAgentRetention';

export type CustomAgentDeletedItem = CustomAgentListDeletedResult['agents'][number];

export interface RenameRestoreModalState {
  readonly id: string;
  readonly originalName: string;
  readonly draftName: string;
  readonly error: string;
  readonly submitting: boolean;
}

export interface RecentlyDeletedCustomAgentsClientPort {
  readonly listDeleted: () => Promise<CustomAgentListDeletedResult>;
  readonly restoreDeleted: (request: CustomAgentRestoreDeletedRequest) => Promise<CustomAgentMutationResult>;
}

export interface RecentlyDeletedCustomAgentsDeps {
  readonly client?: RecentlyDeletedCustomAgentsClientPort;
  readonly message: CustomAgentMessageResolver;
  readonly notify: (text: string, type: 'success' | 'info' | 'error') => void;
  readonly getActiveNames: () => readonly string[];
  readonly onRestored: (agent: CustomAgent) => void;
  readonly refreshActiveList: () => Promise<void> | void;
  readonly getChangeSeq?: () => number;
  readonly now?: () => number;
}

const CONTROL_CHAR_PATTERN = /\p{Cc}/u;

/**
 * 管理“最近删除”列表读取、展开收起、恢复及重名改名恢复弹窗；可不挂组件直接单测。
 */
export function useRecentlyDeletedCustomAgents(deps: RecentlyDeletedCustomAgentsDeps) {
  const client = deps.client ?? customAgentsClient;
  const now = deps.now ?? (() => Date.now());

  const deletedAgents = shallowRef<readonly CustomAgentDeletedItem[]>([]);
  const expanded = ref(false);
  const restoringId = ref<string | null>(null);
  const renameModal = shallowRef<RenameRestoreModalState | null>(null);

  let loadSeq = 0;

  async function refresh(): Promise<void> {
    const seq = ++loadSeq;
    try {
      const result = await client.listDeleted();
      if (seq !== loadSeq) return;
      const currentNow = now();
      deletedAgents.value = result.agents.filter(
        agent => !computeDeletedAgentRetention(agent.deleted_at, currentNow).expired,
      );
      if (deletedAgents.value.length === 0) {
        expanded.value = false;
      }
    } catch (error: unknown) {
      if (seq !== loadSeq) return;
      console.warn('[custom-agents] 读取最近删除列表失败', error);
    }
  }

  function toggleExpanded(): void {
    expanded.value = !expanded.value;
  }

  function validateRenameInput(rawName: string): string {
    const trimmed = rawName.trim();
    if (!trimmed) return deps.message('customAgents.validation.nameRequired');
    if (trimmed.length > CUSTOM_AGENT_NAME_MAX_LENGTH) {
      return deps.message('customAgents.validation.nameTooLong', { max: CUSTOM_AGENT_NAME_MAX_LENGTH });
    }
    if (CONTROL_CHAR_PATTERN.test(trimmed)) {
      return deps.message('customAgents.validation.nameControlChars');
    }
    return '';
  }

  function openRenameModal(item: Pick<CustomAgentDeletedItem, 'id' | 'name'>): void {
    renameModal.value = {
      id: item.id,
      originalName: item.name,
      draftName: buildRenameRestoreSuggestion(item.name, deps.getActiveNames()),
      error: '',
      submitting: false,
    };
  }

  function updateRenameDraft(name: string): void {
    if (!renameModal.value) return;
    renameModal.value = {
      ...renameModal.value,
      draftName: name,
      error: '',
    };
  }

  function closeRenameModal(): void {
    renameModal.value = null;
  }

  async function restore(item: CustomAgentDeletedItem): Promise<void> {
    if (restoringId.value) return;
    restoringId.value = item.id;
    try {
      const result = await client.restoreDeleted({ id: item.id });
      if (result.status === 'ok') {
        deletedAgents.value = deletedAgents.value.filter(entry => entry.id !== item.id);
        if (deletedAgents.value.length === 0) expanded.value = false;
        deps.onRestored(result.agent);
        deps.notify(deps.message('customAgents.deleted.restored', { name: result.agent.definition.name }), 'success');
        void deps.refreshActiveList();
        void refresh();
        return;
      }
      if (result.code === 'name_conflict') {
        openRenameModal(item);
        return;
      }
      deps.notify(resolveCustomAgentFailureMessage(result, deps.message), 'error');
      void refresh();
      void deps.refreshActiveList();
    } catch (error: unknown) {
      console.warn('[custom-agents] 恢复已删除 Agent 失败', error);
      deps.notify(deps.message('customAgents.error.actionFailed'), 'error');
    } finally {
      if (restoringId.value === item.id) restoringId.value = null;
    }
  }

  async function submitRenameRestore(): Promise<void> {
    const modal = renameModal.value;
    if (!modal || modal.submitting) return;
    const validationError = validateRenameInput(modal.draftName);
    if (validationError) {
      renameModal.value = { ...modal, error: validationError };
      return;
    }

    const trimmedName = modal.draftName.trim();
    renameModal.value = { ...modal, submitting: true, error: '' };
    try {
      const result = await client.restoreDeleted({ id: modal.id, name: trimmedName });
      if (result.status === 'ok') {
        renameModal.value = null;
        deletedAgents.value = deletedAgents.value.filter(entry => entry.id !== modal.id);
        if (deletedAgents.value.length === 0) expanded.value = false;
        deps.onRestored(result.agent);
        deps.notify(deps.message('customAgents.deleted.restored', { name: result.agent.definition.name }), 'success');
        void deps.refreshActiveList();
        void refresh();
        return;
      }
      if (result.code === 'name_conflict') {
        renameModal.value = {
          ...modal,
          submitting: false,
          error: resolveCustomAgentFailureMessage(result, deps.message),
        };
        return;
      }
      renameModal.value = null;
      deps.notify(resolveCustomAgentFailureMessage(result, deps.message), 'error');
      void refresh();
      void deps.refreshActiveList();
    } catch (error: unknown) {
      console.warn('[custom-agents] 改名恢复已删除 Agent 失败', error);
      renameModal.value = {
        ...modal,
        submitting: false,
        error: deps.message('customAgents.error.actionFailed'),
      };
    }
  }

  const stopWatch = deps.getChangeSeq
    ? watch(deps.getChangeSeq, () => {
        void refresh();
      })
    : null;

  function dispose(): void {
    stopWatch?.();
  }

  if (getCurrentScope()) {
    onScopeDispose(dispose);
  }

  return {
    deletedAgents,
    expanded,
    restoringId,
    renameModal,
    refresh,
    toggleExpanded,
    restore,
    updateRenameDraft,
    closeRenameModal,
    submitRenameRestore,
    dispose,
  };
}
