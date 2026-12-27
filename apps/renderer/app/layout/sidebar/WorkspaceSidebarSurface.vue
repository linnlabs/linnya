<!--
  apps/renderer/app/layout/sidebar/WorkspaceSidebarSurface.vue

  左侧工作区侧边栏组合面：负责串联 workspace、conversation、knowledge base 等跨 domain 能力。
  具体展示拆到 sidebar/components，避免 app-level 编排容器重新膨胀成大而全组件。
-->
<template>
  <div
    class="workspace-sidebar"
    :class="[
      `workspace-sidebar--${effectiveSidebarNav}`,
      `workspace-sidebar--${sidebarMode}`,
    ]"
  >
    <SidebarListNav
      v-if="effectiveSidebarNav === 'list'"
      :active-scene="activeScene"
      :is-custom-agents-active="activeScene === 'custom-agents'"
      :is-plugin-store-active="isPluginStoreActive()"
      :is-scheduled-tasks-active="activeScene === 'scheduled-tasks'"
      :scheduled-tasks-unread="scheduledTasksStore.unreadTotal"
      :is-workbench-active="activeScene === 'workbench'"
      :workbench-needs="workbenchStore.needsUserCount"
      :workbench-needs-partial="workbenchStore.isNeedsCountPartial"
      @new-conversation="handleNewConversation"
      @knowledge-base-click="handleKnowledgeBaseClick"
      @custom-agents-click="handleOpenCustomAgents(null)"
      @plugin-store-click="handlePluginStoreClick"
      @scheduled-tasks-click="handleOpenScheduledTasks(null)"
      @workbench-click="handleOpenWorkbench"
    />

    <SidebarProjectNav
      v-else
      :project-name="projectNavProjectName"
      :sidebar-mode="sidebarMode"
      :overview-selected="activeScene === 'project-overview'"
      :custom-agents-selected="activeScene === 'custom-agents'"
      :scheduled-tasks-selected="activeScene === 'scheduled-tasks'"
      :scheduled-tasks-unread="navigationScope.currentProjectId ? scheduledTasksStore.unreadInProject(navigationScope.currentProjectId) : 0"
      :inbox-selected="projectInbox.selected.value"
      :inbox-pending-count="projectInbox.pendingCount.value"
      :chat-search-query="projectChatSearchQuery"
      :file-search-query="projectFileSearchQuery"
      :show-create-menu="showProjectCreateMenu"
      :create-options="projectCreateOptions"
      @back="handleBackToList"
      @open-overview="handleOpenCurrentProjectOverview"
      @open-custom-agents="handleOpenCustomAgents(navigationScope.currentProjectId ?? null)"
      @open-scheduled-tasks="handleOpenScheduledTasks(navigationScope.currentProjectId ?? null)"
      @open-inbox="projectInbox.openInbox"
      @set-mode="setSidebarMode"
      @new-conversation="handleNewConversation"
      @toggle-create-menu="toggleProjectCreateMenu"
      @close-create-menu="showProjectCreateMenu = false"
      @create-selection="handleProjectCreateSelection"
      @update:chat-search-query="projectChatSearchQuery = $event"
      @update:file-search-query="projectFileSearchQuery = $event"
    />

    <SkeletonRows
      v-if="projectsStore.isLoading"
      class="workspace-sidebar-skeleton"
      :label="workspaceMessage('workspace.sidebar.state.loadingProjects')"
      :rows="8"
      icon
    />

    <div v-else-if="projectsStore.error" class="error-state">
      <ErrorCircleIcon class="error-icon" />
      <p>{{ workspaceMessage('workspace.sidebar.state.error') }}</p>
    </div>

    <SidebarContent
      v-else
      ref="sidebarContentRef"
      :sidebar-nav="effectiveSidebarNav"
      :sidebar-mode="sidebarMode"
      :current-scope="currentScope"
      :show-assistant-history="showAssistantHistory"
      :projects="projectsStore.projects"
      :is-workspace-scene="isWorkspaceScene"
      :project-chat-search-query="projectChatSearchQuery"
      :project-tree="treeStore.projectTree"
      :filtered-project-tree="filteredProjectTree"
      :current-project-name="currentProjectName"
      :is-filtering-project-files="isFilteringProjectFiles"
      :is-drag-over-root="isDragOverRoot"
      :should-show-project-tree-loading="shouldShowProjectTreeLoading"
      :is-project-files-panel-visible="isProjectFilesPanelVisible"
      :is-project-expanded="isProjectExpanded"
      :get-conversation-reveal-pulse-key="getConversationRevealPulseKey"
      :workspace-message="workspaceMessage"
      @create-project="handleCreateProjectRequest"
      @root-drag-over="handleRootDragOver"
      @root-drag-leave="handleRootDragLeave"
      @root-drop="handleRootDrop"
      @display-change="scheduleSidebarOverlayScrollUpdate"
      @project-chat-click="handleProjectChatClick"
      @open-project="handleOpenProject"
      @open-project-overview="handleOpenProjectOverview"
      @edit-project="promptEditSpecificProject"
      @delete-project="handleDeleteProject"
      @project-conversation-prefetch="handleProjectConversationPrefetch"
      @project-conversation-selected="handleProjectConversationSelected"
      @collapse-transition-start="handleProjectCollapseTransitionStart"
      @collapse-transition-end="handleProjectCollapseTransitionEnd"
      @tree-item-click="handleTreeItemClick"
      @create-file="handleCreateFile"
      @create-folder="createNewFolder"
      @show-context-menu="handleContextMenuRequest"
      @edit-active-project="promptEditProject"
      @ai-init-project="initializeExistingProjectWithAi"
    />

    <ContextMenu
      :visible="contextMenu.visible"
      :x="contextMenu.x"
      :y="contextMenu.y"
      :item="contextMenu.item"
      :batch-selection="isBatchContextMenu"
      @close="contextMenu.visible = false"
      @select="handleMenuSelect"
    />

    <CreateProjectModal
      :show="showCreateProjectDialog"
      :is-edit-mode="isEditMode"
      :initial-data="editProjectData"
      :templates="projectTemplates"
      @close="closeProjectDialog"
      @confirm="handleProjectDialogConfirm"
      @ai-create="handleAiCreateProject"
    />

    <AlertDialog
      :visible="showDeleteProjectDialog"
      :message="deleteDialogMessage"
      :risk-message="deleteDialogRisk"
      :is-confirmation="true"
      :title="workspaceMessage('workspace.sidebar.project.delete.title')"
      :confirm-text="workspaceMessage('workspace.sidebar.project.delete.confirm')"
      :cancel-text="workspaceMessage('workspace.sidebar.project.delete.cancel')"
      :is-dangerous-action="true"
      @confirm="handleConfirmDeleteProject"
      @cancel="handleCancelDeleteProject"
      @close="handleCancelDeleteProject"
    />

    <SidebarAssetPreview
      :image-preview="imagePreview"
      :text-preview="textPreview"
      @close-image="closeAssetImagePreview"
      @image-error="handleImagePreviewLoadError"
      @close-text="closeTextPreview"
    />
  </div>
</template>

<script setup>
import { loadProjectCatalog } from '@/domains/workspace/features/project-catalog';
import { computed, nextTick, onBeforeUnmount, onMounted, provide, ref, watch } from 'vue';
import { useWorkspaceProjectsStore, useWorkspaceSelectionStore} from '@/domains/workspace/store';
import { useWorkspaceTree } from '@/domains/workspace/tree';
import { useAssistantStore } from '@/domains/conversation/store/assistantStore';
import { useChatFlowOrchestrator } from '@/domains/conversation/services/orchestration/chatFlowOrchestrator';
import { applyConversationAgentChoice } from '@/domains/conversation/features/agent-choice';
import { useApplicationSurface, useConversationAgentChoices } from '@/app/plugins/composables';
import { startProjectPlanningConversation } from '@/app/layout/orchestration/startProjectPlanningConversation';
import { useHistoryList } from '@/domains/conversation/history/list';
import { useFileStore } from '@/app/active-document';
import { useNotificationStore } from '@/app/notification';
import { useLocalizedCreatableDocumentTypes } from '@/app/plugins/ui/useDocumentTypePresentation';
import { getDocumentTypeByNodeType, getDocumentActionMenuByActiveType } from '@/app/plugins/registry';
import { freezeWorkspaceDocumentActionContext } from '@/app/plugins/orchestration/workspaceDocumentActionContext';
import { selectDocumentAction } from '@/app/plugins/orchestration/selectDocumentAction';
import { useEnabledPluginsStore } from '@/app/plugins/enabledPluginsStore';
import { getNavigationScopeKey, useNavigationScope } from '@/app/navigation';
import { useSidebarConversationHistoryRevealStore } from '@/app/layout/store/sidebarConversationHistoryRevealStore';
import { getWorkspaceNavigationPort } from '@/shared/ports/workspaceNavigationPort';
import { useScheduledTasksStore } from '@/domains/scheduled-tasks';
import { useWorkbenchStore } from '@/domains/workbench';
import { AlertDialog, SkeletonRows } from '@linnya/renderer-ui';
import { ErrorCircleIcon } from '@linnya/renderer-ui/icons';
import { useOverlayScrollViewport } from '@linnya/renderer-ui/scroll';
import { ContextMenu, CreateProjectModal, filterProjectTreeByName, isPluginStoreEntrySelected, shouldRetainExpandedProjects, useContextMenu, useDocumentOperations, useProjectOperations, useSidebarDragDrop, useSidebarProjectExpansionStore } from '@/domains/workspace/ui/sidebar';
import SidebarAssetPreview from '@/app/layout/sidebar/components/SidebarAssetPreview.vue';
import SidebarContent from '@/app/layout/sidebar/components/SidebarContent.vue';
import SidebarListNav from '@/app/layout/sidebar/components/SidebarListNav.vue';
import SidebarProjectNav from '@/app/layout/sidebar/components/SidebarProjectNav.vue';
import { useSidebarAssetPreviewState } from '@/app/layout/sidebar/composables/useSidebarAssetPreviewState';
import { useSidebarFileTreeOpen } from '@/app/layout/sidebar/composables/useSidebarFileTreeOpen';
import { useSidebarProjectDelete } from '@/app/layout/sidebar/composables/useSidebarProjectDelete';
import { useSidebarProjectInbox } from '@/app/layout/sidebar/composables/useSidebarProjectInbox';
import { openProjectWorkspaceFromSidebar } from '@/app/layout/orchestration/openProjectWorkspaceFromSidebar';
import { deleteProjectFromSidebar } from '@/app/layout/orchestration/projectDeletion';
import { workspaceGateway } from '@/shared/ipc/workspaceGateway';
import { useWorkspaceLocalization } from '@/domains/workspace/ui/useWorkspaceLocalization';
import { workspaceAssetImagePreviewApi } from '@/domains/workspace/features/asset-image-preview';
import { resolveCurrentLayoutMessage } from '@/app/layout/functions/resolveCurrentLayoutMessage';

const props = defineProps({
  activeScene: {
    type: String,
    default: 'workspace',
  },
  sidebarNav: {
    type: String,
    default: 'list',
    validator: (value) => value === 'list' || value === 'project',
  },
  sidebarMode: {
    type: String,
    default: 'chat',
    validator: (value) => value === 'chat' || value === 'files',
  },
});

const emit = defineEmits([
  'knowledge-base-click',
  'plugin-store-click',
  'set-sidebar-nav',
  'set-sidebar-mode',
  'view-switch',
]);

const projectsStore = useWorkspaceProjectsStore();
const treeStore = useWorkspaceTree();
const selectionStore = useWorkspaceSelectionStore();
const projectExpansionStore = useSidebarProjectExpansionStore();
const assistantStore = useAssistantStore();
const chatFlowOrchestrator = useChatFlowOrchestrator();
const conversationAgentChoices = useConversationAgentChoices();
const historyListStore = useHistoryList();
const fileStore = useFileStore();
const notificationStore = useNotificationStore();
const scheduledTasksStore = useScheduledTasksStore();
const workbenchStore = useWorkbenchStore();
const enabledPluginsStore = useEnabledPluginsStore();
const navigationScope = useNavigationScope();
const sidebarHistoryRevealStore = useSidebarConversationHistoryRevealStore();
const { workspaceMessage } = useWorkspaceLocalization();

const isBatchContextMenu = computed(() => (
  contextMenu.value.item !== null
  && selectionStore.selectedNodeIds.size > 1
  && selectionStore.selectedNodeIds.has(contextMenu.value.item.id)
));

const {
  imagePreview,
  textPreview,
  closeTextPreview,
} = useSidebarAssetPreviewState();
const hasObservedLoadedProjectListForExpansion = ref(false);
const sidebarContentRef = ref(null);
const showProjectCreateMenu = ref(false);
const projectChatSearchQuery = ref('');
const projectFileSearchQuery = ref('');
const revealPulseScopeKey = ref(null);
const revealPulseKey = ref(0);
const projectHistoryDrawerReadyPromises = new Map();
const creatableDocumentTypes = useLocalizedCreatableDocumentTypes();

const startProjectPlanning = (project) => startProjectPlanningConversation({
  project,
  openProjectWorkspace: (projectId) => openProjectWorkspaceFromSidebar(projectId, { startNewConversation: true }),
  chooseAgent: (agentChoiceId) => applyConversationAgentChoice({
    assistantStore,
    scopeStore: navigationScope,
    agentChoiceId,
    choices: conversationAgentChoices.value,
  }),
  send: (text, projectMetadata, onAccepted) => chatFlowOrchestrator.sendChatMessage(
    { text },
    { projectMetadata },
    undefined,
    { onUserMessageCommitted: onAccepted },
  ),
  resolveInitialMessage: resolveCurrentLayoutMessage,
});

const knowledgeSurface = useApplicationSurface('knowledge-base');

const {
  showCreateProjectDialog,
  isEditMode,
  editProjectData,
  projectTemplates,
  promptAndCreateProject,
  promptEditProject,
  promptEditSpecificProject,
  closeProjectDialog,
  handleProjectDialogConfirm,
  handleAiCreateProject,
  initializeExistingProjectWithAi,
  deleteProject,
} = useProjectOperations(projectsStore, notificationStore, {
  openProjectWorkspace: openProjectWorkspaceFromSidebar,
  startProjectPlanning,
  deleteProject: deleteProjectFromSidebar,
  // 关联由知识库应用槽保存；槽不可用（插件停用）时新建弹窗也不显示选择，这里直接跳过。
  async saveProjectCreationSelection(projectId, ids) {
    const save = knowledgeSurface.value?.contribution.saveProjectCreationSelection;
    if (save) await save(projectId, ids, new AbortController().signal);
  },
});

const { isDragOverRoot, handleRootDragOver, handleRootDragLeave, handleRootDrop } = useSidebarDragDrop(notificationStore);

const {
  openDocumentByNodeType,
  createNewFile,
  createNewFolder,
} = useDocumentOperations(treeStore, notificationStore);

const {
  handleTreeItemClick,
  openAssetImagePreview,
  openAssetFilePreview,
  closeAssetImagePreview,
  handleImagePreviewLoadError,
} = useSidebarFileTreeOpen({
  treeStore,
  selectionStore,
  projectsStore,
  assistantStore,
  enabledPluginsStore,
  notificationStore,
  workspaceGateway,
  imagePreviewApi: workspaceAssetImagePreviewApi,
  openDocumentByNodeType,
  imagePreview,
  textPreview,
  workspaceMessage,
});

const { contextMenu, handleContextMenuRequest, handleMenuSelect } = useContextMenu(treeStore, fileStore, notificationStore, {
  openAssetImagePreview,
  openAssetFilePreview,
  createNewFile,
  createNewFolder,
  onAddToKnowledgeBase: async (item) => {
    const documentType = getDocumentTypeByNodeType(item.type);
    if (!documentType || !item.projectId) return;
    const context = freezeWorkspaceDocumentActionContext({
      projectId: item.projectId, documentId: item.id, activeDocumentType: documentType.activeDocumentType,
      displayName: item.name || workspaceMessage('workspace.sidebar.node.untitledDocument'),
    });
    const menu = getDocumentActionMenuByActiveType(documentType.activeDocumentType, enabledPluginsStore.enabledPluginIds);
    await selectDocumentAction(menu, 'add-to-kb', context);
  },
});

// 中文说明：
// - 右键菜单与 TreeItem 的 More 菜单必须共用同一份 action 分发逻辑（避免维护两套）
// - TreeItem 仅负责 UI（菜单展示/定位），业务动作统一在 app 组合面的 useContextMenu 内处理
provide('workspaceHandleMenuSelect', (payload) => handleMenuSelect(payload));

const sidebarMode = computed(() => props.sidebarMode);
const currentScope = computed(() => navigationScope.currentScope);
const projectInbox = useSidebarProjectInbox(currentScope);
const showAssistantHistory = computed(() => (
  currentScope.value.kind === 'linnya-assistant'
  && sidebarHistoryRevealStore.latestRequest?.scope.kind === 'linnya-assistant'
));
const effectiveSidebarNav = computed(() => {
  if (props.sidebarNav === 'project' && currentScope.value.kind === 'project') {
    return 'project';
  }

  return 'list';
});
const isWorkspaceScene = computed(() => props.activeScene === 'workspace');
const hasScrollableSidebarContent = computed(() => !projectsStore.isLoading && !projectsStore.error);

const readExposedElementRef = (exposedValue) => {
  return exposedValue && typeof exposedValue === 'object' && 'value' in exposedValue
    ? exposedValue.value
    : exposedValue ?? null;
};
const sidebarContentHostRef = computed(() => readExposedElementRef(sidebarContentRef.value?.sidebarContentHostRef));
const sidebarContentViewportMountRef = computed(() => readExposedElementRef(sidebarContentRef.value?.sidebarContentViewportMountRef));
const sidebarContentViewportRef = ref(null);

const handleCreateProjectRequest = () => {
  // 用户填写弹窗时先回到列表起点，新项目插入时才能看见完整的推移动效。
  sidebarContentViewportRef.value?.scrollTo({
    top: 0,
    behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
  });
  void promptAndCreateProject();
};

const projectCreateOptions = computed(() => [
  { value: 'folder', text: workspaceMessage('workspace.sidebar.fileTree.newFolder') },
  { isSeparator: true },
  ...creatableDocumentTypes.value.map((documentType) => ({
    value: documentType.createRequestType,
    text: documentType.localizedText.label,
  })),
]);

const projectNavProjectName = computed(() => {
  if (currentScope.value.kind !== 'project') return workspaceMessage('workspace.sidebar.project.fallbackName');
  const project = projectsStore.projects.find((item) => item.id === currentScope.value.projectId);
  return project ? project.name : workspaceMessage('workspace.sidebar.project.fallbackName');
});

const currentProjectName = computed(() => {
  if (!projectsStore.activeProjectId) return workspaceMessage('workspace.sidebar.projectFiles.fallbackName');
  const project = projectsStore.projects.find((item) => item.id === projectsStore.activeProjectId);
  return project ? project.name : workspaceMessage('workspace.sidebar.projectFiles.fallbackName');
});

const filteredProjectTree = computed(() => {
  return filterProjectTreeByName(treeStore.projectTree, projectFileSearchQuery.value);
});
const isFilteringProjectFiles = computed(() => projectFileSearchQuery.value.trim().length > 0);
const shouldShowProjectTreeLoading = computed(() => {
  if (!treeStore.isLoading) return false;
  const activeProjectId = projectsStore.activeProjectId;
  if (!activeProjectId) return true;

  return treeStore.loadedProjectId !== activeProjectId || treeStore.projectTree.length === 0;
});
const isProjectFilesPanelVisible = computed(() => {
  return Boolean(projectsStore.activeProjectId);
});
const {
  showDeleteProjectDialog,
  deleteDialogMessage,
  deleteDialogRisk,
  handleDeleteProject,
  handleConfirmDeleteProject,
  handleCancelDeleteProject,
} = useSidebarProjectDelete({
  getProjects: () => projectsStore.projects,
  deleteProject,
  countNeeds: projectId => workbenchStore.summary?.projects.find(project => project.project_id === projectId)?.needs.length ?? 0,
  workspaceMessage,
});

const {
  init: initSidebarOverlayScroll,
  getInstance: getSidebarOverlayScrollInstance,
  scheduleUpdate: scheduleSidebarOverlayScrollUpdate,
  beginStructureTransition: beginSidebarOverlayScrollStructureTransition,
  finishStructureTransition: finishSidebarOverlayScrollStructureTransition,
  destroy: destroySidebarOverlayScroll,
} = useOverlayScrollViewport({
  bindings: {
    hostRef: sidebarContentHostRef,
    viewportMountRef: sidebarContentViewportMountRef,
    viewportRef: sidebarContentViewportRef,
  },
  options: {
    // 拖动侧栏时宽度每帧都变，但行不换行、滚动范围不变；每帧测量会强制重算所有行的样式。
    update: { debounce: { resize: [120, 360] } },
  },
});

const isPluginStoreActive = () => {
  return isPluginStoreEntrySelected(props.activeScene);
};

const isProjectExpanded = (projectId) => {
  return projectExpansionStore.isProjectExpanded(projectId);
};

const getConversationRevealPulseKey = (scope) => {
  return revealPulseScopeKey.value === getNavigationScopeKey(scope) ? revealPulseKey.value : 0;
};

const ensureSidebarOverlayScroll = async () => {
  if (!hasScrollableSidebarContent.value) {
    destroySidebarOverlayScroll();
    return;
  }

  await nextTick();
  initSidebarOverlayScroll();
};

const handleProjectCollapseTransitionStart = () => {
  beginSidebarOverlayScrollStructureTransition();
};

const handleProjectCollapseTransitionEnd = () => {
  finishSidebarOverlayScrollStructureTransition();
};

const ensureProjectHistoryReadyForDrawer = async (projectId) => {
  const scope = { kind: 'project', projectId };
  if (historyListStore.hasLoadedScope(scope)) {
    return;
  }
  const pendingReady = projectHistoryDrawerReadyPromises.get(projectId);
  if (pendingReady) {
    await pendingReady;
    return;
  }

  // 中文说明：项目列表里的历史对话是按需挂载的；先预热列表，避免抽屉展开时先闪一下“加载中”。
  const readyPromise = historyListStore.loadScopeList(scope, {
    refresh: false,
    loadAll: true,
    limit: 100,
  }).finally(() => {
    projectHistoryDrawerReadyPromises.delete(projectId);
  });
  projectHistoryDrawerReadyPromises.set(projectId, readyPromise);
  await readyPromise;
};

const rememberExpandedProject = (projectId) => {
  projectExpansionStore.expandProject(projectId);
};

const toggleExpandedProject = (projectId) => {
  projectExpansionStore.toggleProject(projectId);
};

const setSidebarMode = (mode) => {
  showProjectCreateMenu.value = false;
  emit('set-sidebar-mode', mode);
};

const handleNewConversation = async () => {
  try {
    await getWorkspaceNavigationPort().openDraftConversation(currentScope.value);
  } catch (error) {
    console.warn('[WorkspaceSidebarSurface] 新建对话失败：', error);
  }
};

const handleProjectChatClick = async (projectId) => {
  if (!isProjectExpanded(projectId)) {
    await ensureProjectHistoryReadyForDrawer(projectId);
  }

  toggleExpandedProject(projectId);
};

const handleProjectConversationPrefetch = (projectId) => {
  if (isProjectExpanded(projectId)) return;
  void ensureProjectHistoryReadyForDrawer(projectId);
};

const handleOpenProject = async (projectId) => {
  try {
    const opened = await openProjectWorkspaceFromSidebar(projectId);
    if (opened) emit('set-sidebar-nav', 'project');
    return opened;
  } catch (error) {
    console.warn('[WorkspaceSidebarSurface] 打开项目态已取消：', error);
    return false;
  }
};

const handleOpenProjectOverview = async (projectId) => {
  if (!projectsStore.projects.some((item) => item.id === projectId)) return;
  try {
    if (await getWorkspaceNavigationPort().openProjectOverview(projectId)) rememberExpandedProject(projectId);
  } catch (error) {
    console.warn('[WorkspaceSidebarSurface] 打开项目概览已取消：', error);
  }
};

const handleOpenScheduledTasks = async (projectId) => {
  try {
    await getWorkspaceNavigationPort().openScheduledTasks({ projectId });
  } catch (error) {
    console.warn('[WorkspaceSidebarSurface] 打开定时任务已取消：', error);
  }
};

const handleOpenWorkbench = async () => {
  try {
    await getWorkspaceNavigationPort().openWorkbench();
  } catch (error) {
    console.warn('[WorkspaceSidebarSurface] 打开工作台已取消：', error);
  }
};

const handleOpenCustomAgents = async (projectId) => {
  try {
    await getWorkspaceNavigationPort().openCustomAgents({ projectId });
  } catch (error) {
    console.warn('[WorkspaceSidebarSurface] 打开 Agent 管理已取消：', error);
  }
};

const handleOpenCurrentProjectOverview = () => {
  const projectId = navigationScope.currentProjectId;
  if (projectId) void handleOpenProjectOverview(projectId);
};

const handleBackToList = () => {
  showProjectCreateMenu.value = false;
  emit('set-sidebar-nav', 'list');
};

const toggleProjectCreateMenu = () => {
  showProjectCreateMenu.value = !showProjectCreateMenu.value;
};

const handleProjectCreateSelection = async (value) => {
  if (!value) return;

  try {
    if (value === 'folder') {
      await createNewFolder();
      return;
    }

    await createNewFile({ type: value });
  } finally {
    showProjectCreateMenu.value = false;
  }
};

// 当前项目随导航范围同步；点击后又去了别处时，不能在这里改回点过的项目。
const handleProjectConversationSelected = (projectId) => {
  rememberExpandedProject(projectId);
};

// 保存和收起当前文档由导航入口负责；这里先停用一次，会在改点别处时留下没有会话的编辑器。
const handleKnowledgeBaseClick = () => {
  emit('knowledge-base-click');
};

const handlePluginStoreClick = () => {
  emit('plugin-store-click');
};

const handleCreateFile = async (payload) => {
  const type = payload?.type || 'document';
  await createNewFile({ type });
};

onMounted(() => {
  loadProjectCatalog();
  void ensureSidebarOverlayScroll();
});

onBeforeUnmount(() => {
  destroySidebarOverlayScroll();
});

watch(
  [
    hasScrollableSidebarContent,
    effectiveSidebarNav,
    sidebarMode,
    () => projectsStore.projects.length,
    () => treeStore.projectTree.length,
    () => assistantStore.activeConversationId,
  ],
  async () => {
    if (!hasScrollableSidebarContent.value) {
      destroySidebarOverlayScroll();
      return;
    }
    if (!getSidebarOverlayScrollInstance()) {
      await ensureSidebarOverlayScroll();
    }
    scheduleSidebarOverlayScrollUpdate();
  },
  { flush: 'post' },
);

watch(
  () => getNavigationScopeKey(currentScope.value),
  () => sidebarHistoryRevealStore.dismiss(),
);

watch(
  () => sidebarHistoryRevealStore.latestRequest,
  async (request) => {
    if (!request) return;

    const scopeKey = getNavigationScopeKey(request.scope);
    revealPulseScopeKey.value = scopeKey;
    revealPulseKey.value += 1;

    if (request.scope.kind === 'project') {
      projectChatSearchQuery.value = '';
      await ensureProjectHistoryReadyForDrawer(request.scope.projectId);
      rememberExpandedProject(request.scope.projectId);
      emit('set-sidebar-nav', 'project');
      emit('set-sidebar-mode', 'chat');
    } else {
      emit('set-sidebar-nav', 'list');
    }

    await nextTick();
    scheduleSidebarOverlayScrollUpdate();
  },
);

watch(
  [
    () => projectsStore.isLoading,
    () => projectsStore.projects.map((project) => project.id),
  ],
  ([isLoadingProjects, projectIds]) => {
    if (!shouldRetainExpandedProjects({
      isLoadingProjects,
      projectIds,
      hasObservedLoadedProjectList: hasObservedLoadedProjectListForExpansion.value,
    })) {
      return;
    }

    hasObservedLoadedProjectListForExpansion.value = true;
    projectExpansionStore.retainExistingProjects(projectIds);
  },
  { immediate: true, flush: 'post' },
);
</script>
