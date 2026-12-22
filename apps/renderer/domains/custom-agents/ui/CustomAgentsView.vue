<!--
  Agent 管理整页：只负责衔接编辑会话、删除撤销流程与弹窗展示，列表与编辑页之间切换。
-->
<template>
  <main class="custom-agents-view" data-testid="custom-agents-view">
    <!-- 列表一直挂着，从编辑或历史版本返回时滚动位置不变。 -->
    <div v-show="editor.mode.value === 'list' && !history.active.value" class="custom-agents-page" data-linnya-scrollbar="large">
      <div class="custom-agents-page__inner">
        <CustomAgentList
          :agents="store.agents"
          :deleted-agents="recentlyDeleted.deletedAgents.value"
          :deleted-expanded="recentlyDeleted.expanded.value"
          :restoring-deleted-id="recentlyDeleted.restoringId.value"
          :now-ms="nowMs"
          :load-state="store.loadState"
          :builtin-agents="builtinAgents"
          :projects="projects"
          :project-filter="projectFilter"
          @create="startNew"
          @open="editor.openExisting"
          @duplicate="handleDuplicateFromList"
          @request-delete="requestDeleteFromList"
          @toggle-deleted="recentlyDeleted.toggleExpanded"
          @restore-deleted="recentlyDeleted.restore"
          @retry="retryList"
          @update:project-filter="value => { projectFilter = value; }"
        />
      </div>
    </div>

    <div v-if="editor.mode.value !== 'list' || history.active.value" class="custom-agents-page" data-linnya-scrollbar="large">
      <div class="custom-agents-page__inner custom-agents-page__inner--edit">
        <CustomAgentHistoryView
          v-if="history.active.value"
          :versions="history.versions.value"
          :current-version="history.currentVersion.value"
          :selected-version-number="history.selectedVersionNumber.value"
          :selected-version="history.selectedVersion.value"
          :list-loading="history.listLoading.value"
          :detail-loading="history.detailLoading.value"
          :load-error="history.loadError.value"
          :restoring="history.restoring.value"
          :projects="projects"
          @select-version="history.selectVersion"
          @restore="history.restoreSelected"
          @back-to-edit="handleBackFromHistory"
          @retry="history.retry"
        />
        <SkeletonRows
          v-else-if="editor.editorLoading.value"
          class="custom-agent-skeleton"
          :rows="6"
          :label="customAgentMessage('customAgents.title')"
        />
        <div v-else-if="editor.editorLoadError.value" class="custom-agent-state" role="alert">
          <p>{{ editor.editorLoadError.value }}</p>
          <div class="custom-agent-state__actions">
            <BaseButton variant="secondary" size="md" @click="editor.retryLoad">
              {{ customAgentMessage('customAgents.retry') }}
            </BaseButton>
            <BaseButton variant="ghost" size="md" @click="editor.returnToListImmediately">
              {{ customAgentMessage('customAgents.editor.back') }}
            </BaseButton>
          </div>
        </div>
        <CustomAgentEditor
          v-else-if="editor.draft.value"
          :draft="editor.draft.value"
          :is-new="editor.mode.value === 'create'"
          :is-dirty="editor.isDirty.value"
          :detail="editor.editingDetail.value"
          :saving="editor.saving.value"
          :server-errors="editor.serverErrors.value"
          :projects="projects"
          @update:draft="editor.updateDraft"
          @save="editor.save"
          @back="editor.requestBackToList"
          @open-history="handleOpenHistory"
          @duplicate="handleDuplicateFromEditor"
          @request-delete="requestDeleteFromEditor"
          @request-draw-icon="handleRequestDrawIcon"
          @request-try-chat="handleRequestTryChat"
        />
      </div>
    </div>

    <!-- 放弃修改确认框 -->
    <AlertDialog
      :visible="editor.discardDialogVisible.value"
      :title="customAgentMessage('customAgents.discard.title')"
      :message="customAgentMessage('customAgents.discard.message')"
      :confirm-text="customAgentMessage('customAgents.discard.confirm')"
      :cancel-text="customAgentMessage('customAgents.discard.cancel')"
      is-confirmation
      is-dangerous-action
      default-action="cancel"
      @confirm="editor.resolveDiscardDialog(true)"
      @cancel="editor.resolveDiscardDialog(false)"
    />

    <!-- 保存版本冲突确认框 -->
    <AlertDialog
      :visible="editor.conflictState.value !== null"
      :title="customAgentMessage('customAgents.conflict.title')"
      :message="customAgentMessage('customAgents.conflict.message')"
      :confirm-text="customAgentMessage('customAgents.conflict.overwrite')"
      :cancel-text="customAgentMessage('customAgents.conflict.viewLatest')"
      :close-is-cancel="false"
      is-confirmation
      @confirm="editor.resolveConflict('overwrite')"
      @cancel="editor.resolveConflict('view_latest')"
      @close="editor.dismissConflict"
    />

    <!-- 删除确认框 -->
    <DeleteCustomAgentDialog
      :visible="deleteFlow.deleteTarget.value !== null"
      :agent-name="deleteFlow.deleteTarget.value?.name ?? ''"
      :scheduled-task-count="deleteTargetScheduledTaskCount"
      @confirm="deleteFlow.confirmDelete"
      @cancel="deleteFlow.cancelDelete"
    />

    <!-- 最近删除重名改名恢复弹窗 -->
    <RenameRestoreAgentModal
      :modal="recentlyDeleted.renameModal.value"
      @update:name="recentlyDeleted.updateRenameDraft"
      @confirm="recentlyDeleted.submitRenameRestore"
      @cancel="recentlyDeleted.closeRenameModal"
    />
  </main>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useHistoryTime, useLocalization } from '@app/localization';
import type { CustomAgentListItem } from '@app/schemas/custom-agent-requests';
import { AlertDialog, BaseButton, SkeletonRows } from '@linnya/renderer-ui';
import { useNotificationStore } from '@/app/notification';
import { useConversationAgentChoices } from '@/app/plugins/composables';
import { resolveConversationAgentChoiceTextPresentation } from '@/app/plugins/functions/pluginContributionPresentation';
import { useWorkspaceProjectsStore } from '@/domains/workspace/store';
import { registerNavigationLeaveGuard } from '@/shared/ports/navigationLeaveGuardPort';
import type { BuiltinAgentSummary } from '../definitions/customAgentDraft';
import { ALL_PROJECTS_FILTER } from '../functions/customAgentFilters';
import { refreshCustomAgents } from '../orchestration/refreshCustomAgents';
import { useCustomAgentDeleteFlow } from '../orchestration/useCustomAgentDeleteFlow';
import { useCustomAgentEditorSession } from '../orchestration/useCustomAgentEditorSession';
import { useCustomAgentVersionHistory } from '../orchestration/useCustomAgentVersionHistory';
import { useRecentlyDeletedCustomAgents } from '../orchestration/useRecentlyDeletedCustomAgents';
import { useCustomAgentsStore } from '../store/customAgentsStore';
import CustomAgentEditor from './CustomAgentEditor.vue';
import CustomAgentHistoryView from './CustomAgentHistoryView.vue';
import CustomAgentList from './CustomAgentList.vue';
import DeleteCustomAgentDialog from './DeleteCustomAgentDialog.vue';
import RenameRestoreAgentModal from './RenameRestoreAgentModal.vue';
import { useCustomAgentLocalization } from './useCustomAgentLocalization';
import '../styles/customAgents.css';

const props = defineProps<{
  readonly entry: { readonly projectId: string | null; readonly agentId: string | null; readonly visit: number };
  /** 返回正在使用该 Agent 的未结束定时任务数；由 app 层注入，避免本 domain 直读定时任务 store。 */
  readonly countScheduledTasks?: (agentId: string) => number;
}>();

const emit = defineEmits<{
  'request-draw-icon': [payload: { readonly prompt: string; readonly projectId: string | null }];
  'request-try-chat': [payload: { readonly agentId: string; readonly projectId: string | null }];
}>();

const { customAgentMessage } = useCustomAgentLocalization();
const { t } = useLocalization();
const { historyTime, now } = useHistoryTime();
const nowMs = computed(() => now.value);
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

const projectFilter = ref<string>(ALL_PROJECTS_FILTER);
watch(projects, (nextProjects) => {
  if (projectFilter.value !== ALL_PROJECTS_FILTER && !nextProjects.some(project => project.id === projectFilter.value)) {
    projectFilter.value = ALL_PROJECTS_FILTER;
  }
});

function allOccupiedAgentNames(): string[] {
  return [
    ...store.agents.map(agent => agent.name),
    ...builtinAgents.value.map(agent => agent.name),
  ];
}

const recentlyDeleted = useRecentlyDeletedCustomAgents({
  message: customAgentMessage,
  notify: (text, type) => { notifications.show(text, type); },
  getActiveNames: allOccupiedAgentNames,
  onRestored: agent => store.applyAgent(agent),
  refreshActiveList: () => refreshCustomAgents(),
  getChangeSeq: () => store.changeSeq,
  now: () => nowMs.value,
});

const deleteFlow = useCustomAgentDeleteFlow({
  message: customAgentMessage,
  showNotice: (text, type, options) => notifications.show(text, type, options),
  hideNotice: id => notifications.hide(id),
  onDeleted: (agentId) => {
    store.removeAgent(agentId);
    editor.handleAgentDeleted(agentId);
    void recentlyDeleted.refresh();
  },
  onRestored: (agent) => {
    store.applyAgent(agent);
    void recentlyDeleted.refresh();
  },
  refreshList: () => refreshCustomAgents(),
});

const deleteTargetScheduledTaskCount = computed(() => {
  const id = deleteFlow.deleteTarget.value?.id;
  if (!id || !props.countScheduledTasks) return 0;
  return props.countScheduledTasks(id);
});

const editor = useCustomAgentEditorSession({
  message: customAgentMessage,
  notify: (text, type) => { notifications.show(text, type); },
  applyAgent: agent => store.applyAgent(agent),
  refreshList: () => refreshCustomAgents(),
  getChangeSeq: () => store.changeSeq,
  isSelfDeleting: agentId => deleteFlow.deletingAgentId.value === agentId,
  isPaused: () => history.active.value,
});

const history = useCustomAgentVersionHistory({
  message: customAgentMessage,
  formatTime: historyTime,
  notify: (text, type) => { notifications.show(text, type); },
  onRestored: async (agent) => {
    store.applyAgent(agent);
    await editor.openExisting(agent.id);
  },
  onDeletedElsewhere: () => {
    editor.returnToListImmediately();
  },
  refreshList: () => refreshCustomAgents(),
  getChangeSeq: () => store.changeSeq,
});

async function handleOpenHistory(): Promise<void> {
  const agentId = editor.editingAgentId.value;
  const version = editor.editingDetail.value?.version;
  if (!agentId || version === undefined) return;
  if (!await editor.confirmCanLeave()) return;
  await history.open(agentId, version);
}

function handleBackFromHistory(): void {
  const targetId = history.agentId.value;
  history.close();
  if (!targetId) return;
  if (editor.mode.value !== 'edit' || editor.editingAgentId.value !== targetId) {
    void editor.openExisting(targetId);
  } else {
    void editor.syncFromRemoteChange();
  }
}

function startNew(): void {
  const defaultProjectId = props.entry.projectId && projects.value.some(project => project.id === props.entry.projectId)
    ? props.entry.projectId
    : null;
  editor.startNew({
    usedColors: store.agents.map(agent => agent.color),
    defaultProjectId,
  });
}

function handleDuplicateFromList(agent: CustomAgentListItem): void {
  void editor.startDuplicate({
    agentId: agent.id,
    existingNames: allOccupiedAgentNames(),
  });
}

async function handleDuplicateFromEditor(): Promise<void> {
  const detail = editor.editingDetail.value;
  if (!detail) return;
  if (!await editor.confirmCanLeave()) return;
  editor.startDuplicateFromDefinition({
    definition: detail.definition,
    existingNames: allOccupiedAgentNames(),
  });
}

function requestDeleteFromList(agent: CustomAgentListItem): void {
  deleteFlow.requestDelete({ id: agent.id, name: agent.name });
}

function requestDeleteFromEditor(): void {
  if (!editor.editingAgentId.value) return;
  const name = editor.editingDetail.value?.definition.name ?? editor.draft.value?.name.trim() ?? '';
  deleteFlow.requestDelete({ id: editor.editingAgentId.value, name });
}

function handleRequestDrawIcon(payload: { readonly prompt: string }): void {
  emit('request-draw-icon', {
    prompt: payload.prompt,
    projectId: props.entry.projectId,
  });
}

/** 试聊用的是已保存的版本，有改动先存；没存上就留在编辑页，由保存流程提示原因。 */
async function handleRequestTryChat(): Promise<void> {
  const agentId = editor.editingAgentId.value;
  if (!agentId) return;
  if (editor.isDirty.value && !await editor.save()) return;
  emit('request-try-chat', { agentId, projectId: props.entry.projectId });
}

function retryList(): void {
  void refreshCustomAgents();
  void recentlyDeleted.refresh();
}

/** 从对话卡片的“查看”进来时直接打开那个 Agent，从侧栏进来（agentId 为空）时是列表。 */
function openEntry(): void {
  history.close();
  if (props.entry.agentId) void editor.openExisting(props.entry.agentId);
  else editor.returnToListImmediately();
}

// 已经停在这一页时再次进入（已过离开拦截）。
watch(() => props.entry.visit, openEntry);

let unregisterLeaveGuard: (() => void) | null = null;

onMounted(() => {
  openEntry();
  void recentlyDeleted.refresh();
  unregisterLeaveGuard = registerNavigationLeaveGuard(() => editor.confirmCanLeave());
});

onBeforeUnmount(() => {
  unregisterLeaveGuard?.();
  unregisterLeaveGuard = null;
  history.dispose();
  editor.dispose();
  recentlyDeleted.dispose();
});
</script>
