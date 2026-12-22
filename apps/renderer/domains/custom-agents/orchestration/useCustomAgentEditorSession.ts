import { computed, getCurrentScope, onScopeDispose, ref, shallowRef, watch } from 'vue';
import type { CustomAgent, CustomAgentColor } from '@app/schemas/custom-agents';
import type { CustomAgentDetail } from '@app/schemas/custom-agent-requests';
import { customAgentsClient } from '../adapters/customAgentsClient';
import type { CustomAgentDraft, CustomAgentFieldErrors } from '../definitions/customAgentDraft';
import type { CustomAgentMessageResolver } from '../definitions/customAgentMessages';
import {
  buildDuplicateAgentName,
  createDuplicateCustomAgentDraft,
} from '../functions/customAgentDuplicate';
import {
  createNewCustomAgentDraft,
  draftFromDefinition,
  draftToDefinition,
  isCustomAgentDraftDirty,
} from '../functions/customAgentDraft';
import { resolveCustomAgentFailureMessage, type CustomAgentFailure } from '../functions/customAgentErrors';
import {
  resolveCustomAgentVersionConflict,
  saveCustomAgentDefinition,
  type ConflictResolutionChoice,
  type CustomAgentEditorClientPort,
  type SaveCustomAgentRequest,
} from './customAgentEditorFlow';

export type CustomAgentViewMode = 'list' | 'create' | 'edit';

export interface CustomAgentConflictState {
  readonly agentId: string;
  readonly currentVersion: number;
}

export interface CustomAgentEditorSessionDeps {
  readonly client?: CustomAgentEditorClientPort;
  readonly message: CustomAgentMessageResolver;
  readonly notify: (text: string, type: 'success' | 'info' | 'error') => void;
  readonly applyAgent: (agent: CustomAgent) => void;
  readonly refreshList: () => Promise<void> | void;
  readonly getChangeSeq?: () => number;
  readonly isSelfDeleting?: (agentId: string) => boolean;
  /** 正在看历史版本时暂停编辑会话的远端同步，避免与历史页重复提示。 */
  readonly isPaused?: () => boolean;
}

/**
 * 管理 Agent 编辑会话的完整流程：打开/新建、读取详情、草稿与基准比对、保存、
 * 版本冲突处理、远端推送换新或被删回列表，以及未保存离开询问。
 * 可不挂载组件直接实例化与单测。
 */
export function useCustomAgentEditorSession(deps: CustomAgentEditorSessionDeps) {
  const client = deps.client ?? customAgentsClient;

  const mode = ref<CustomAgentViewMode>('list');
  const editingAgentId = ref<string | null>(null);
  const editingDetail = shallowRef<CustomAgentDetail | null>(null);
  const baselineDraft = shallowRef<CustomAgentDraft | null>(null);
  const draft = shallowRef<CustomAgentDraft | null>(null);
  const editorLoading = ref(false);
  const editorLoadError = ref('');
  const saving = ref(false);
  const serverErrors = ref<CustomAgentFieldErrors>({});
  const conflictState = shallowRef<CustomAgentConflictState | null>(null);
  const discardDialogVisible = ref(false);

  let loadSeq = 0;
  let selfMutating = false;
  let pendingDiscardResolver: ((discard: boolean) => void) | null = null;

  const isDirty = computed(() => {
    if (mode.value === 'list' || !draft.value || !baselineDraft.value) return false;
    return isCustomAgentDraftDirty(draft.value, baselineDraft.value);
  });

  function resetEditorState(): void {
    loadSeq += 1;
    mode.value = 'list';
    editingAgentId.value = null;
    editingDetail.value = null;
    baselineDraft.value = null;
    draft.value = null;
    editorLoading.value = false;
    editorLoadError.value = '';
    saving.value = false;
    serverErrors.value = {};
    conflictState.value = null;
  }

  function returnToListImmediately(): void {
    resetEditorState();
  }

  function applyLoadedDetail(detail: CustomAgentDetail): void {
    mode.value = 'edit';
    editingAgentId.value = detail.id;
    editingDetail.value = detail;
    baselineDraft.value = draftFromDefinition(detail.definition);
    draft.value = draftFromDefinition(detail.definition);
    serverErrors.value = {};
    conflictState.value = null;
    editorLoadError.value = '';
  }

  function startNew(options: {
    readonly usedColors: readonly CustomAgentColor[];
    readonly defaultProjectId: string | null;
  }): void {
    const fresh = createNewCustomAgentDraft(options);
    resetEditorState();
    mode.value = 'create';
    baselineDraft.value = fresh;
    draft.value = {
      ...fresh,
      selectedSkills: [...fresh.selectedSkills],
      projectIds: [...fresh.projectIds],
    };
  }

  function startDuplicateFromDefinition(options: {
    readonly definition: CustomAgentDetail['definition'];
    readonly existingNames: readonly string[];
  }): void {
    const duplicateName = buildDuplicateAgentName(options.definition.name, options.existingNames, {
      suffix: deps.message('customAgents.duplicate.suffix'),
    });
    const duplicated = createDuplicateCustomAgentDraft(options.definition, duplicateName);
    resetEditorState();
    mode.value = 'create';
    // 基准取空白新建草稿，确保刚复制进来即为有改动：可直接点“保存”，未保存离开也会询问。
    baselineDraft.value = createNewCustomAgentDraft({ usedColors: [], defaultProjectId: null });
    draft.value = duplicated;
  }

  async function startDuplicate(options: {
    readonly agentId: string;
    readonly existingNames: readonly string[];
  }): Promise<void> {
    resetEditorState();
    mode.value = 'create';
    editorLoading.value = true;
    const seq = ++loadSeq;
    try {
      const result = await client.get({ id: options.agentId });
      if (seq !== loadSeq) return;
      if (result.status === 'ok') {
        startDuplicateFromDefinition({
          definition: result.agent.definition,
          existingNames: options.existingNames,
        });
        return;
      }
      deps.notify(deps.message('customAgents.editor.deletedElsewhereUnnamed'), 'info');
      returnToListImmediately();
    } catch (error: unknown) {
      if (seq !== loadSeq) return;
      console.warn('[custom-agents] 读取待复制的 Agent 详情失败', error);
      deps.notify(deps.message('customAgents.error.actionFailed'), 'error');
      returnToListImmediately();
    } finally {
      if (seq === loadSeq) editorLoading.value = false;
    }
  }

  async function openExisting(agentId: string): Promise<void> {
    resetEditorState();
    mode.value = 'edit';
    editingAgentId.value = agentId;
    editorLoading.value = true;
    const seq = ++loadSeq;
    try {
      const result = await client.get({ id: agentId });
      if (seq !== loadSeq) return;
      if (result.status === 'ok') {
        applyLoadedDetail(result.agent);
        return;
      }
      deps.notify(deps.message('customAgents.editor.deletedElsewhereUnnamed'), 'info');
      returnToListImmediately();
    } catch (error: unknown) {
      if (seq !== loadSeq) return;
      console.warn('[custom-agents] 读取 Agent 详情失败', error);
      editorLoadError.value = deps.message('customAgents.editor.loadFailed');
    } finally {
      if (seq === loadSeq) editorLoading.value = false;
    }
  }

  function retryLoad(): void {
    if (editingAgentId.value) void openExisting(editingAgentId.value);
  }

  function updateDraft(next: CustomAgentDraft): void {
    const prev = draft.value;
    draft.value = next;
    // 用户修改名称或项目后清掉对应的服务端字段报错。
    if (serverErrors.value.name && prev?.name !== next.name) {
      serverErrors.value = { ...serverErrors.value, name: undefined };
    }
    if (serverErrors.value.projectIds && prev?.projectIds !== next.projectIds) {
      serverErrors.value = { ...serverErrors.value, projectIds: undefined };
    }
  }

  function applySavedResult(agent: CustomAgent, detail: CustomAgentDetail): void {
    deps.applyAgent(agent);
    applyLoadedDetail(detail);
    deps.notify(deps.message('customAgents.editor.saved'), 'success');
  }

  function handleSaveFailure(failure: CustomAgentFailure): void {
    const text = resolveCustomAgentFailureMessage(failure, deps.message);
    if (failure.code === 'name_conflict') {
      serverErrors.value = { ...serverErrors.value, name: text };
      return;
    }
    if (failure.code === 'project_not_found') {
      serverErrors.value = { ...serverErrors.value, projectIds: text };
      return;
    }
    deps.notify(text, 'error');
  }

  /** 返回这次是否真的存上了；遇到冲突、校验不过或已删除都留给对应的提示处理，返回 false。 */
  async function save(): Promise<boolean> {
    if (!draft.value || saving.value) return false;
    let request: SaveCustomAgentRequest;
    if (mode.value === 'create') {
      request = {
        mode: 'create',
        definition: draftToDefinition(draft.value),
      };
    } else if (mode.value === 'edit' && editingAgentId.value && editingDetail.value) {
      request = {
        mode: 'update',
        agentId: editingAgentId.value,
        expectedVersion: editingDetail.value.version,
        definition: draftToDefinition(draft.value),
      };
    } else {
      return false;
    }

    saving.value = true;
    selfMutating = true;
    serverErrors.value = {};
    try {
      const outcome = await saveCustomAgentDefinition(request, client);
      if (outcome.status === 'saved') {
        applySavedResult(outcome.agent, outcome.detail);
        void deps.refreshList();
        return true;
      }
      if (outcome.status === 'version_conflict') {
        if (editingAgentId.value) {
          conflictState.value = { agentId: editingAgentId.value, currentVersion: outcome.currentVersion };
        }
        return false;
      }
      if (outcome.status === 'deleted') {
        deps.notify(deps.message('customAgents.error.deleted'), 'info');
        returnToListImmediately();
        void deps.refreshList();
        return false;
      }
      handleSaveFailure(outcome.failure);
      return false;
    } catch (error: unknown) {
      console.warn('[custom-agents] 保存 Agent 失败', error);
      deps.notify(deps.message('customAgents.error.actionFailed'), 'error');
      return false;
    } finally {
      saving.value = false;
      selfMutating = false;
    }
  }

  async function resolveConflict(choice: ConflictResolutionChoice): Promise<void> {
    const conflict = conflictState.value;
    if (!conflict || !draft.value || saving.value) return;
    conflictState.value = null;
    saving.value = true;
    selfMutating = true;
    try {
      const definition = draftToDefinition(draft.value);
      const outcome = await resolveCustomAgentVersionConflict(
        {
          choice,
          agentId: conflict.agentId,
          currentVersion: conflict.currentVersion,
          definition,
        },
        client,
      );
      if (outcome.status === 'overwritten') {
        applySavedResult(outcome.agent, outcome.detail);
        void deps.refreshList();
        return;
      }
      if (outcome.status === 'loaded_latest') {
        applyLoadedDetail(outcome.detail);
        void deps.refreshList();
        return;
      }
      if (outcome.status === 'version_conflict') {
        conflictState.value = { agentId: conflict.agentId, currentVersion: outcome.currentVersion };
        return;
      }
      if (outcome.status === 'deleted') {
        deps.notify(deps.message('customAgents.error.deleted'), 'info');
        returnToListImmediately();
        void deps.refreshList();
        return;
      }
      handleSaveFailure(outcome.failure);
    } catch (error: unknown) {
      console.warn('[custom-agents] 处理版本冲突失败', error);
      deps.notify(deps.message('customAgents.error.actionFailed'), 'error');
    } finally {
      saving.value = false;
      selfMutating = false;
    }
  }

  function dismissConflict(): void {
    conflictState.value = null;
  }

  function confirmCanLeave(): Promise<boolean> {
    if (!isDirty.value) return Promise.resolve(true);
    if (pendingDiscardResolver) return Promise.resolve(false);
    discardDialogVisible.value = true;
    return new Promise<boolean>((resolve) => {
      pendingDiscardResolver = resolve;
    });
  }

  function resolveDiscardDialog(discard: boolean): void {
    discardDialogVisible.value = false;
    const resolve = pendingDiscardResolver;
    pendingDiscardResolver = null;
    if (discard) {
      // 确认放弃后立即清空草稿，避免同一导航链里再次触发未保存提示。
      resetEditorState();
    }
    resolve?.(discard);
  }

  async function requestBackToList(): Promise<void> {
    if (!await confirmCanLeave()) return;
    returnToListImmediately();
  }

  async function syncFromRemoteChange(): Promise<void> {
    if (deps.isPaused?.()) return;
    if (mode.value !== 'edit' || !editingAgentId.value || editorLoading.value || selfMutating) return;
    const agentId = editingAgentId.value;
    if (deps.isSelfDeleting?.(agentId)) return;
    const seq = ++loadSeq;
    try {
      const result = await client.get({ id: agentId });
      if (seq !== loadSeq || mode.value !== 'edit' || editingAgentId.value !== agentId) return;
      if (result.status !== 'ok') {
        const deletedName = editingDetail.value?.definition.name;
        deps.notify(
          deletedName
            ? deps.message('customAgents.editor.deletedElsewhere', { name: deletedName })
            : deps.message('customAgents.editor.deletedElsewhereUnnamed'),
          'info',
        );
        returnToListImmediately();
        return;
      }
      if (result.agent.version === editingDetail.value?.version) return;
      // 无未保存改动时直接换成最新版；有未保存改动时保留现场，等保存时走冲突处理。
      if (!isDirty.value) {
        applyLoadedDetail(result.agent);
      }
    } catch (error: unknown) {
      console.warn('[custom-agents] 同步最新 Agent 失败', error);
    }
  }

  function handleAgentDeleted(agentId: string): void {
    if (editingAgentId.value === agentId) {
      returnToListImmediately();
    }
  }

  const stopChangeWatch = deps.getChangeSeq
    ? watch(deps.getChangeSeq, () => {
        void syncFromRemoteChange();
      })
    : null;

  function dispose(): void {
    stopChangeWatch?.();
    discardDialogVisible.value = false;
    if (pendingDiscardResolver) {
      const resolve = pendingDiscardResolver;
      pendingDiscardResolver = null;
      resolve(false);
    }
  }

  if (getCurrentScope()) {
    onScopeDispose(dispose);
  }

  return {
    mode,
    editingAgentId,
    editingDetail,
    draft,
    isDirty,
    editorLoading,
    editorLoadError,
    saving,
    serverErrors,
    conflictState,
    discardDialogVisible,
    startNew,
    startDuplicate,
    startDuplicateFromDefinition,
    openExisting,
    retryLoad,
    updateDraft,
    save,
    resolveConflict,
    dismissConflict,
    confirmCanLeave,
    resolveDiscardDialog,
    requestBackToList,
    returnToListImmediately,
    syncFromRemoteChange,
    handleAgentDeleted,
    dispose,
  };
}
