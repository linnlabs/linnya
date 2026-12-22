<!--
  Agent 管理整页：在列表页与新建/编辑页之间切换。
  - 编辑有未保存改动时通过布局导航离开拦截端口询问“放弃修改？”；
  - 收到 custom-agents:changed 推送时，无未保存改动则静默换新，有则留待保存时走冲突处理；
  - 编辑的 Agent 在别处被删时提示并回到列表。
-->
<template>
  <main class="custom-agents-view" data-testid="custom-agents-view">
    <!-- 列表一直挂着，从编辑返回时滚动位置不变。 -->
    <div v-show="mode === 'list'" class="custom-agents-page" data-linnya-scrollbar="large">
      <div class="custom-agents-page__inner">
        <CustomAgentList
          :agents="store.agents"
          :load-state="store.loadState"
          :builtin-agents="builtinAgents"
          :projects="projects"
          :project-filter="projectFilter"
          @create="startNew"
          @open="openExisting"
          @request-delete="requestDeleteFromList"
          @retry="retryList"
          @update:project-filter="value => { projectFilter = value; }"
        />
      </div>
    </div>

    <div v-if="mode !== 'list'" class="custom-agents-page" data-linnya-scrollbar="large">
      <div class="custom-agents-page__inner custom-agents-page__inner--edit">
        <SkeletonRows
          v-if="editorLoading"
          class="custom-agent-skeleton"
          :rows="6"
          :label="customAgentMessage('customAgents.title')"
        />
        <div v-else-if="editorLoadError" class="custom-agent-state" role="alert">
          <p>{{ editorLoadError }}</p>
          <div class="custom-agent-state__actions">
            <BaseButton variant="secondary" size="md" @click="retryEditorLoad">
              {{ customAgentMessage('customAgents.retry') }}
            </BaseButton>
            <BaseButton variant="ghost" size="md" @click="returnToListImmediately">
              {{ customAgentMessage('customAgents.editor.back') }}
            </BaseButton>
          </div>
        </div>
        <CustomAgentEditor
          v-else-if="draft"
          :draft="draft"
          :is-new="mode === 'create'"
          :is-dirty="isDirty"
          :detail="editingDetail"
          :saving="saving"
          :server-errors="serverErrors"
          :projects="projects"
          :resolve-agent-name="resolveAgentName"
          @update:draft="handleDraftUpdate"
          @save="handleSave"
          @back="handleBackToList"
          @request-delete="requestDeleteFromEditor"
        />
      </div>
    </div>

    <!-- 放弃修改确认框 -->
    <AlertDialog
      :visible="discardDialogVisible"
      :title="customAgentMessage('customAgents.discard.title')"
      :message="customAgentMessage('customAgents.discard.message')"
      :confirm-text="customAgentMessage('customAgents.discard.confirm')"
      :cancel-text="customAgentMessage('customAgents.discard.cancel')"
      is-confirmation
      is-dangerous-action
      default-action="cancel"
      @confirm="resolveDiscardDialog(true)"
      @cancel="resolveDiscardDialog(false)"
    />

    <!-- 保存版本冲突确认框 -->
    <AlertDialog
      :visible="conflictState !== null"
      :title="customAgentMessage('customAgents.conflict.title')"
      :message="customAgentMessage('customAgents.conflict.message')"
      :confirm-text="customAgentMessage('customAgents.conflict.overwrite')"
      :cancel-text="customAgentMessage('customAgents.conflict.viewLatest')"
      :close-is-cancel="false"
      is-confirmation
      @confirm="handleConflictChoice('overwrite')"
      @cancel="handleConflictChoice('view_latest')"
      @close="conflictState = null"
    />

    <!-- 删除确认框 -->
    <DeleteCustomAgentDialog
      :visible="deleteTarget !== null"
      :agent-name="deleteTarget?.name ?? ''"
      @confirm="confirmDelete"
      @cancel="deleteTarget = null"
    />
  </main>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue';
import { useLocalization } from '@app/localization';
import type { CustomAgentDefinition } from '@app/schemas/custom-agents';
import type { CustomAgentDetail, CustomAgentListItem } from '@app/schemas/custom-agent-requests';
import { AlertDialog, BaseButton, SkeletonRows } from '@linnya/renderer-ui';
import { useNotificationStore } from '@/app/notification';
import { useConversationAgentChoices } from '@/app/plugins/composables';
import { resolveConversationAgentChoiceTextPresentation } from '@/app/plugins/functions/pluginContributionPresentation';
import { useWorkspaceProjectsStore } from '@/domains/workspace/store';
import { registerNavigationLeaveGuard } from '@/shared/ports/navigationLeaveGuardPort';
import { customAgentsClient } from '../adapters/customAgentsClient';
import type { BuiltinAgentSummary, CustomAgentDraft, CustomAgentFieldErrors } from '../definitions/customAgentDraft';
import {
  createNewCustomAgentDraft,
  draftFromDefinition,
  draftToDefinition,
  isCustomAgentDraftDirty,
} from '../functions/customAgentDraft';
import { resolveCustomAgentFailureMessage } from '../functions/customAgentErrors';
import { ALL_PROJECTS_FILTER } from '../functions/customAgentFilters';
import {
  deleteCustomAgentById,
  resolveCustomAgentVersionConflict,
  restoreDeletedCustomAgentById,
  saveCustomAgentDefinition,
  type ConflictResolutionChoice,
} from '../orchestration/customAgentEditorFlow';
import { refreshCustomAgents } from '../orchestration/refreshCustomAgents';
import { startCustomAgentsLifecycle } from '../orchestration/startCustomAgentsLifecycle';
import { useCustomAgentsStore } from '../store/customAgentsStore';
import CustomAgentEditor from './CustomAgentEditor.vue';
import CustomAgentList from './CustomAgentList.vue';
import DeleteCustomAgentDialog from './DeleteCustomAgentDialog.vue';
import { useCustomAgentLocalization } from './useCustomAgentLocalization';
import '../styles/customAgents.css';

const props = defineProps<{
  readonly entry: { readonly projectId: string | null; readonly visit: number };
}>();

const { customAgentMessage } = useCustomAgentLocalization();
const { t } = useLocalization();
const store = useCustomAgentsStore();
const projectsStore = useWorkspaceProjectsStore();
const notifications = useNotificationStore();
const conversationAgentChoices = useConversationAgentChoices();

const projects = computed(() =>
  projectsStore.projects.map(project => ({ id: project.id, name: project.name })));

const builtinAgents = computed<readonly BuiltinAgentSummary[]>(() =>
  conversationAgentChoices.value
    .filter(choice => !choice.menuHidden)
    .map((choice) => {
      const text = resolveConversationAgentChoiceTextPresentation(choice, t);
      return {
        id: choice.id,
        name: text.menuText,
        description: text.ariaLabel,
        iconComponent: choice.iconComponent,
      };
    }));

const builtinAgentNameByAgentId = computed(() => new Map<string, string>(
  conversationAgentChoices.value.map((choice) => [
    choice.agentId,
    resolveConversationAgentChoiceTextPresentation(choice, t).pillText,
  ] as const),
));

function resolveAgentName(agentId: string): string | null {
  return builtinAgentNameByAgentId.value.get(agentId)
    ?? store.agentById(agentId)?.name
    ?? null;
}

// ---- 列表筛选 ----

const projectFilter = ref<string>(ALL_PROJECTS_FILTER);
watch(projects, (nextProjects) => {
  if (projectFilter.value !== ALL_PROJECTS_FILTER && !nextProjects.some(project => project.id === projectFilter.value)) {
    projectFilter.value = ALL_PROJECTS_FILTER;
  }
});

// ---- 编辑态与状态 ----

type ViewMode = 'list' | 'create' | 'edit';

const mode = ref<ViewMode>('list');
const editingAgentId = ref<string | null>(null);
const editingDetail = shallowRef<CustomAgentDetail | null>(null);
const baselineDefinition = shallowRef<CustomAgentDefinition | null>(null);
const baselineVersion = ref<number | null>(null);
const initialNewDraft = shallowRef<CustomAgentDraft | null>(null);
const draft = shallowRef<CustomAgentDraft | null>(null);
const editorLoading = ref(false);
const editorLoadError = ref('');
const saving = ref(false);
const serverErrors = ref<CustomAgentFieldErrors>({});
const conflictState = shallowRef<{ readonly agentId: string; readonly currentVersion: number } | null>(null);

let loadSeq = 0;
let selfDeletingId: string | null = null;
let selfMutating = false;

const isDirty = computed(() => {
  if (mode.value === 'list' || !draft.value) return false;
  return isCustomAgentDraftDirty(
    draft.value,
    mode.value === 'edit' ? baselineDefinition.value : null,
    initialNewDraft.value ?? undefined,
  );
});

function handleDraftUpdate(next: CustomAgentDraft): void {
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

function resetEditorState(): void {
  loadSeq += 1;
  mode.value = 'list';
  editingAgentId.value = null;
  editingDetail.value = null;
  baselineDefinition.value = null;
  baselineVersion.value = null;
  initialNewDraft.value = null;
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
  editingAgentId.value = detail.id;
  editingDetail.value = detail;
  baselineDefinition.value = detail.definition;
  baselineVersion.value = detail.version;
  draft.value = draftFromDefinition(detail.definition);
  serverErrors.value = {};
  conflictState.value = null;
  editorLoadError.value = '';
}

function startNew(): void {
  const defaultProjectId = props.entry.projectId && projects.value.some(project => project.id === props.entry.projectId)
    ? props.entry.projectId
    : null;
  const fresh = createNewCustomAgentDraft({
    usedColors: store.agents.map(agent => agent.color),
    defaultProjectId,
  });
  resetEditorState();
  mode.value = 'create';
  initialNewDraft.value = fresh;
  draft.value = { ...fresh };
}

async function openExisting(agentId: string): Promise<void> {
  resetEditorState();
  mode.value = 'edit';
  editingAgentId.value = agentId;
  editorLoading.value = true;
  const seq = ++loadSeq;
  try {
    const result = await customAgentsClient.get({ id: agentId });
    if (seq !== loadSeq) return;
    if (result.status === 'ok') {
      applyLoadedDetail(result.agent);
      return;
    }
    notifications.show(customAgentMessage('customAgents.editor.deletedElsewhereUnnamed'), 'info');
    returnToListImmediately();
  } catch (error: unknown) {
    if (seq !== loadSeq) return;
    console.warn('[custom-agents] 读取 Agent 详情失败', error);
    editorLoadError.value = customAgentMessage('customAgents.editor.loadFailed');
  } finally {
    if (seq === loadSeq) editorLoading.value = false;
  }
}

function retryEditorLoad(): void {
  if (editingAgentId.value) void openExisting(editingAgentId.value);
}

// ---- 放弃修改确认与布局离开拦截 ----

const discardDialogVisible = ref(false);
let pendingDiscardResolver: ((discard: boolean) => void) | null = null;

function askDiscardConfirmation(): Promise<boolean> {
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

async function handleBackToList(): Promise<void> {
  if (!await askDiscardConfirmation()) return;
  returnToListImmediately();
}

// 从侧栏再次点击“Agent”时（已过离开拦截），返回列表页。
watch(() => props.entry.visit, (visit, previous) => {
  if (previous !== undefined && visit !== previous) {
    returnToListImmediately();
  }
});

// ---- 推送同步：编辑中别处修改或删除 ----

watch(() => store.changeSeq, () => {
  if (mode.value !== 'edit' || !editingAgentId.value || editorLoading.value || selfMutating) return;
  const agentId = editingAgentId.value;
  if (selfDeletingId === agentId) return;
  const seq = ++loadSeq;
  void customAgentsClient.get({ id: agentId }).then((result) => {
    if (seq !== loadSeq || mode.value !== 'edit' || editingAgentId.value !== agentId) return;
    if (result.status !== 'ok') {
      const deletedName = editingDetail.value?.definition.name;
      notifications.show(
        deletedName
          ? customAgentMessage('customAgents.editor.deletedElsewhere', { name: deletedName })
          : customAgentMessage('customAgents.editor.deletedElsewhereUnnamed'),
        'info',
      );
      returnToListImmediately();
      return;
    }
    if (result.agent.version === baselineVersion.value) return;
    // 无未保存改动时直接换成最新版；有未保存改动时保留现场，等保存时走冲突处理。
    if (!isDirty.value) {
      applyLoadedDetail(result.agent);
    }
  }).catch((error: unknown) => {
    console.warn('[custom-agents] 同步最新 Agent 失败', error);
  });
});

// ---- 保存与冲突处理 ----

function applySavedResult(
  agent: {
    readonly id: string;
    readonly version: number;
    readonly definition: CustomAgentDefinition;
    readonly createdAt: number;
    readonly updatedAt: number;
    readonly deletedAt: number | null;
  },
  detail: CustomAgentDetail | null,
): void {
  store.applyAgent(agent);
  mode.value = 'edit';
  editingAgentId.value = agent.id;
  baselineDefinition.value = agent.definition;
  baselineVersion.value = agent.version;
  draft.value = draftFromDefinition(agent.definition);
  initialNewDraft.value = null;
  serverErrors.value = {};
  conflictState.value = null;
  editingDetail.value = detail ?? {
    id: agent.id,
    version: agent.version,
    definition: agent.definition,
    created_by: editingDetail.value?.created_by ?? { kind: 'user' },
    created_at: editingDetail.value?.created_at ?? agent.createdAt,
    updated_by: { kind: 'user' },
    updated_at: agent.updatedAt,
    deleted_at: agent.deletedAt,
  };
  notifications.show(customAgentMessage('customAgents.editor.saved'), 'success');
}

function handleSaveFailure(failure: Parameters<typeof resolveCustomAgentFailureMessage>[0]): void {
  const text = resolveCustomAgentFailureMessage(failure, customAgentMessage);
  if (failure.code === 'name_conflict') {
    serverErrors.value = { ...serverErrors.value, name: text };
    return;
  }
  if (failure.code === 'project_not_found') {
    serverErrors.value = { ...serverErrors.value, projectIds: text };
    return;
  }
  notifications.show(text, 'error');
}

async function handleSave(): Promise<void> {
  if (!draft.value || saving.value) return;
  saving.value = true;
  selfMutating = true;
  serverErrors.value = {};
  try {
    const isNew = mode.value === 'create';
    const definition = draftToDefinition(draft.value, isNew);
    const outcome = await saveCustomAgentDefinition({
      agentId: isNew ? null : editingAgentId.value,
      expectedVersion: isNew ? null : baselineVersion.value,
      definition,
    });
    if (outcome.status === 'saved') {
      applySavedResult(outcome.agent, outcome.detail);
      void refreshCustomAgents();
      return;
    }
    if (outcome.status === 'version_conflict') {
      if (editingAgentId.value) {
        conflictState.value = { agentId: editingAgentId.value, currentVersion: outcome.currentVersion };
      }
      return;
    }
    if (outcome.status === 'deleted') {
      notifications.show(customAgentMessage('customAgents.error.deleted'), 'info');
      returnToListImmediately();
      void refreshCustomAgents();
      return;
    }
    handleSaveFailure(outcome.failure);
  } catch (error: unknown) {
    console.warn('[custom-agents] 保存 Agent 失败', error);
    notifications.show(customAgentMessage('customAgents.error.actionFailed'), 'error');
  } finally {
    saving.value = false;
    selfMutating = false;
  }
}

async function handleConflictChoice(choice: ConflictResolutionChoice): Promise<void> {
  const conflict = conflictState.value;
  if (!conflict || !draft.value || saving.value) return;
  conflictState.value = null;
  saving.value = true;
  selfMutating = true;
  try {
    const definition = draftToDefinition(draft.value, false);
    const outcome = await resolveCustomAgentVersionConflict({
      choice,
      agentId: conflict.agentId,
      currentVersion: conflict.currentVersion,
      definition,
    });
    if (outcome.status === 'overwritten') {
      applySavedResult(outcome.agent, outcome.detail);
      void refreshCustomAgents();
      return;
    }
    if (outcome.status === 'loaded_latest') {
      applyLoadedDetail(outcome.detail);
      void refreshCustomAgents();
      return;
    }
    if (outcome.status === 'version_conflict') {
      conflictState.value = { agentId: conflict.agentId, currentVersion: outcome.currentVersion };
      return;
    }
    if (outcome.status === 'deleted') {
      notifications.show(customAgentMessage('customAgents.error.deleted'), 'info');
      returnToListImmediately();
      void refreshCustomAgents();
      return;
    }
    handleSaveFailure(outcome.failure);
  } catch (error: unknown) {
    console.warn('[custom-agents] 处理版本冲突失败', error);
    notifications.show(customAgentMessage('customAgents.error.actionFailed'), 'error');
  } finally {
    saving.value = false;
    selfMutating = false;
  }
}

// ---- 删除与撤销 ----

const deleteTarget = shallowRef<{ readonly id: string; readonly name: string } | null>(null);

function requestDeleteFromList(agent: CustomAgentListItem): void {
  deleteTarget.value = { id: agent.id, name: agent.name };
}

function requestDeleteFromEditor(): void {
  if (!editingAgentId.value) return;
  const name = editingDetail.value?.definition.name ?? draft.value?.name.trim() ?? '';
  deleteTarget.value = { id: editingAgentId.value, name };
}

async function undoDelete(agentId: string, name: string, notificationId: number | undefined): Promise<void> {
  if (notificationId !== undefined) notifications.hide(notificationId);
  try {
    const result = await restoreDeletedCustomAgentById(agentId);
    if (result.status === 'ok') {
      store.applyAgent(result.agent);
      void refreshCustomAgents();
      return;
    }
    if (result.code === 'name_conflict') {
      notifications.show(customAgentMessage('customAgents.delete.undoNameConflict', { name }), 'error');
      return;
    }
    if (result.code === 'not_deleted') {
      void refreshCustomAgents();
      return;
    }
    notifications.show(resolveCustomAgentFailureMessage(result, customAgentMessage), 'error');
  } catch (error: unknown) {
    console.warn('[custom-agents] 撤销删除失败', error);
    notifications.show(customAgentMessage('customAgents.error.actionFailed'), 'error');
  }
}

async function confirmDelete(): Promise<void> {
  const target = deleteTarget.value;
  if (!target) return;
  deleteTarget.value = null;
  selfDeletingId = target.id;
  try {
    const result = await deleteCustomAgentById(target.id);
    if (result.status === 'ok') {
      store.removeAgent(target.id);
      if (editingAgentId.value === target.id) {
        returnToListImmediately();
      }
      void refreshCustomAgents();
      let noticeId: number | undefined;
      noticeId = notifications.show(
        customAgentMessage('customAgents.delete.deleted', { name: target.name }),
        'info',
        {
          action: {
            label: customAgentMessage('customAgents.delete.undo'),
            onClick: () => void undoDelete(target.id, target.name, noticeId),
          },
        },
      );
      return;
    }
    notifications.show(resolveCustomAgentFailureMessage(result, customAgentMessage), 'error');
  } catch (error: unknown) {
    console.warn('[custom-agents] 删除 Agent 失败', error);
    notifications.show(customAgentMessage('customAgents.error.actionFailed'), 'error');
  } finally {
    if (selfDeletingId === target.id) selfDeletingId = null;
  }
}

function retryList(): void {
  void refreshCustomAgents();
}

// ---- 生命周期：推送订阅与离开拦截登记 ----

let stopLifecycle: (() => void) | null = null;
let unregisterLeaveGuard: (() => void) | null = null;

onMounted(() => {
  stopLifecycle = startCustomAgentsLifecycle();
  unregisterLeaveGuard = registerNavigationLeaveGuard(() => askDiscardConfirmation());
});

onBeforeUnmount(() => {
  stopLifecycle?.();
  stopLifecycle = null;
  unregisterLeaveGuard?.();
  unregisterLeaveGuard = null;
  if (pendingDiscardResolver) {
    const resolve = pendingDiscardResolver;
    pendingDiscardResolver = null;
    resolve(false);
  }
});
</script>
