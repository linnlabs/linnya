<!--
  设置窗的“我的 Agent”页：衔接编辑会话、历史版本、删除撤销流程与弹窗，在列表和编辑页之间切换。
-->
<template>
  <!-- 列表一直挂着，返回时行不用重新加载。 -->
  <CustomAgentList
    v-show="!isSubpage"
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

  <SettingsPage
    v-if="isSubpage"
    class="custom-agent-subpage"
    :back-label="customAgentMessage(history.active.value ? 'customAgents.history.backToEdit' : 'customAgents.title')"
    @back="goBack"
  >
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
      :shortcuts-paused="isDialogOpen"
      @update:draft="editor.updateDraft"
      @save="editor.save"
      @open-history="handleOpenHistory"
      @duplicate="handleDuplicateFromEditor"
      @request-delete="requestDeleteFromEditor"
      @request-try-chat="handleRequestTryChat"
    />
  </SettingsPage>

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
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useHistoryTime, useLocalization } from '@app/localization';
import type { CustomAgentListItem } from '@app/schemas/custom-agent-requests';
import { AlertDialog, BaseButton, SkeletonRows } from '@linnya/renderer-ui';
import { useNotificationStore } from '@/app/notification';
import { useConversationAgentChoices } from '@/app/plugins/composables';
import { resolveConversationAgentChoiceTextPresentation } from '@/app/plugins/functions/pluginContributionPresentation';
import {
  SettingsPage,
  useSettingsPageLeaveCheck,
  useSettingsSubpageScroll,
} from '@/domains/settings/public';
import { useWorkspaceProjectsStore } from '@/domains/workspace/store';
import { useUIStore } from '@/shared/stores/ui';
import type { BuiltinAgentSummary } from '../definitions/customAgentDraft';
import type { CustomAgentsSettingsEntry } from '../definitions/customAgentsSettings';
import { ALL_PROJECTS_FILTER } from '../functions/customAgentFilters';
import { refreshCustomAgents } from '../orchestration/refreshCustomAgents';
import { useCustomAgentDeleteFlow } from '../orchestration/useCustomAgentDeleteFlow';
import { useCustomAgentEditorSession } from '../orchestration/useCustomAgentEditorSession';
import { useCustomAgentVersionHistory } from '../orchestration/useCustomAgentVersionHistory';
import { useRecentlyDeletedCustomAgents } from '../orchestration/useRecentlyDeletedCustomAgents';
import { getCustomAgentsHostPort } from '../registry/customAgentsHostPort';
import { useCustomAgentsStore } from '../store/customAgentsStore';
import CustomAgentEditor from './CustomAgentEditor.vue';
import CustomAgentHistoryView from './CustomAgentHistoryView.vue';
import CustomAgentList from './CustomAgentList.vue';
import DeleteCustomAgentDialog from './DeleteCustomAgentDialog.vue';
import RenameRestoreAgentModal from './RenameRestoreAgentModal.vue';
import { useCustomAgentLocalization } from './useCustomAgentLocalization';
import '../styles/customAgents.css';

const props = defineProps<{
  /** 从对话等处打开时由设置壳转交；用户自己在设置里翻到这一页时没有。 */
  readonly entry?: CustomAgentsSettingsEntry;
}>();

const { customAgentMessage } = useCustomAgentLocalization();
const { t } = useLocalization();
const { historyTime, now } = useHistoryTime();
const nowMs = computed(() => now.value);
const store = useCustomAgentsStore();
const projectsStore = useWorkspaceProjectsStore();
const notifications = useNotificationStore();
const hostPort = getCustomAgentsHostPort();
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
  return id ? hostPort.countScheduledTasks(id) : 0;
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

/** 历史版本退回编辑页，编辑页退回列表。 */
function goBack(): void {
  // 恢复完成后会自动打开编辑页；这时先退回列表，用户会被重新拉进来。
  if (history.restoring.value) return;
  if (history.active.value) handleBackFromHistory();
  else void editor.requestBackToList();
}

function startNew(): void {
  editor.startNew({
    usedColors: store.agents.map(agent => agent.color),
    // 正在看某个项目的列表时新建，默认只给这个项目用；从项目里打开时列表就停在该项目。
    defaultProjectId: projectFilter.value === ALL_PROJECTS_FILTER ? null : projectFilter.value,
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

/** 试聊用的是已保存的版本，有改动先存；没存上就留在编辑页，由保存流程提示原因。 */
async function handleRequestTryChat(): Promise<void> {
  const agentId = editor.editingAgentId.value;
  if (!agentId) return;
  if (editor.isDirty.value && !await editor.save()) return;
  useUIStore().closeSettingsModal();
  await hostPort.openTryChat(agentId);
}

function retryList(): void {
  void refreshCustomAgents();
  void recentlyDeleted.refresh();
}

/** 列表以外的画面：新建、编辑和历史版本。 */
const isSubpage = computed(() => editor.mode.value !== 'list' || history.active.value);
useSettingsSubpageScroll(() => isSubpage.value);
useSettingsPageLeaveCheck(() => editor.confirmCanLeave());

/** 盖在编辑页上的确认框开着时，⌘S 不能再保存下面的草稿。 */
const isDialogOpen = computed(() =>
  editor.discardDialogVisible.value
  || editor.conflictState.value !== null
  || deleteFlow.deleteTarget.value !== null);

/** 按打开时带的参数就位：筛到那个项目；指定了 Agent 就直接进它的编辑页。 */
function openEntry(): void {
  history.close();
  projectFilter.value = props.entry?.projectId ?? ALL_PROJECTS_FILTER;
  if (props.entry?.agentId) void editor.openExisting(props.entry.agentId);
  else editor.returnToListImmediately();
}

// 已经停在这一页时别处再次请求打开；未保存的修改设置壳已经问过。
watch(() => props.entry, openEntry);

onMounted(() => {
  openEntry();
  void recentlyDeleted.refresh();
});

onBeforeUnmount(() => {
  history.dispose();
  editor.dispose();
  recentlyDeleted.dispose();
});
</script>
