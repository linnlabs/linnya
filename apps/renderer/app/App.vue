<script setup>
import { computed, defineAsyncComponent, onBeforeUnmount, onMounted, onUnmounted, ref, watch } from 'vue';
import { useHoverTooltipService } from '@linnya/renderer-ui';

// 布局组件
import AppLayout from './layout/AppLayout.vue';
import { trackInitialDocumentRegistration } from './layout/orchestration/projectFileNavigationIntent';

// scene 互斥，按当前 scene 加载，避免把非首屏业务页面合进应用入口。
const WorkspaceStage = defineAsyncComponent(() => import('./pages/WorkspaceStage/WorkspaceStage.vue'));
const KnowledgeBasePage = defineAsyncComponent(() => import('./pages/KnowledgeBasePage/KnowledgeBasePage.vue'));
const PluginStorePage = defineAsyncComponent(() => import('./pages/PluginStorePage/PluginStorePage.vue'));
const ProjectOverviewPage = defineAsyncComponent(() => import('./pages/ProjectOverviewPage/ProjectOverviewPage.vue'));
const WorkbenchPage = defineAsyncComponent(() => import('./pages/WorkbenchPage/WorkbenchPage.vue'));
const ScheduledTasksPage = defineAsyncComponent(() => import('./pages/ScheduledTasksPage/ScheduledTasksPage.vue'));
const CustomAgentsPage = defineAsyncComponent(() => import('./pages/CustomAgentsPage/CustomAgentsPage.vue'));

// Stores
import { useLayoutStore } from './layout/store/layoutStore';

// 其他
const FloatingToolbarContainer = defineAsyncComponent(
  () => import('../domains/editor/features/floating-toolbar/ui/FloatingToolbarContainer.vue'),
);
import CommandApprovalPageOwner from '../domains/conversation/features/command-approval/ui/CommandApprovalPageOwner.vue';
import { initFileManager, syncFileManagerHandlers } from '../domains/workspace/services/file-manager/setup';
import { saveBeforeAction } from '../domains/workspace/services/file-manager/index';
import { prepareWindowClose } from './lifecycle/orchestration/prepareWindowClose';
import WindowCloseDecisionHost from './lifecycle/ui/WindowCloseDecisionHost.vue';
import { createWorkspaceNavigation } from './layout/orchestration/workspaceNavigation';
import { registerWorkspaceNavigationPort } from '@/shared/ports/workspaceNavigationPort';
import { createWorkspaceContext } from './layout/orchestration/workspaceContext';
import { registerWorkspaceContextPort } from '@/shared/ports/workspaceContextPort';
import { createWorkspaceDocumentExport } from './layout/orchestration/workspaceDocumentExport';
import { registerWorkspaceDocumentExportPort } from '@/shared/ports/workspaceDocumentExportPort';
import { createMarkdownClipboardHtml } from './layout/orchestration/markdownClipboardHtml';
import { registerMarkdownClipboardHtmlPort } from '@/shared/ports/markdownClipboardHtmlPort';
import { createWorkspaceReferenceContent } from './layout/orchestration/workspaceReferenceContent';
import { registerWorkspaceReferenceContentPort } from '@/shared/ports/workspaceReferenceContentPort';
import { createWorkspaceMutationEffects } from './layout/orchestration/workspaceMutationEffects';
import { registerWorkspaceMutationEffectsPort } from '@/shared/ports/workspaceMutationEffectsPort';
import { createWorkspaceNodeDeletion } from './layout/orchestration/workspaceNodeDeletion';
import { registerWorkspaceNodeDeletionPort } from '@/shared/ports/workspaceNodeDeletionPort';
import { createWorkspaceNodeTransfer } from './layout/orchestration/workspaceNodeTransfer';
import { registerWorkspaceNodeTransferPort } from '@/shared/ports/workspaceNodeTransferPort';
import { createDocumentSurfaceRuntime } from './layout/orchestration/documentRuntime';
import { registerDocumentSurfaceRuntimePort } from '@/shared/ports/documentSurfaceRuntimePort';
import { createMarkdownDocumentEditorRuntime } from './layout/orchestration/markdownDocumentEditorRuntime';
import { registerMarkdownDocumentEditorRuntimePort } from '@/shared/ports/markdownDocumentEditorRuntimePort';
import { useProjectDocumentSurfacePreparation } from './layout/composables/useProjectDocumentSurfacePreparation';
import { useWorkspaceVfsRuntimeContextSync } from './layout/composables/useWorkspaceVfsRuntimeContextSync';
import { useWorkspaceMutationSubscription } from './layout/composables/useWorkspaceMutationSubscription';
import {
  disposeBuiltinRendererPlugins,
  ensureBuiltinRendererPluginsRegistered,
} from './plugins/builtin';
import { useEnabledPluginsStore } from './plugins/enabledPluginsStore';
import { useNavigationScope } from '@/app/navigation';
import { useActiveDocumentPluginAvailabilityGuard } from './plugins/useActiveDocumentPluginAvailabilityGuard';
import {
  getRuntimeRendererPluginLoaderDiagnostics,
  loadRuntimeRendererPlugins,
} from './plugins/loader/runtimeRendererPluginLoader';
import { describeRendererPluginRegistryForDiagnostics } from './plugins/registry';
import { useRendererPluginLoadFailureNotice } from './plugins/ui/useRendererPluginLoadFailureNotice';
import { registerConversationResourceLinkPort } from '@/domains/conversation/features/resource-link';
import { registerDocumentTypePresentationPort } from '@/domains/editor/features/document-references/ports/documentTypePresentationPort';
import { readDocumentTypeIcon, readDocumentTypeRecoveryAction, readDocumentTypePreviewComponent } from './plugins/documentTypePresentation';
import { createConversationResourceLinkPort } from './workflows/conversation-resource-link/orchestration/createConversationResourceLinkPort';
import { registerRunDocumentChangesPort } from '@/domains/conversation/features/run-document-changes';
import { createRunDocumentChangesPort } from './workflows/conversation-run-document-changes/orchestration/createRunDocumentChangesPort';
import { registerRunScheduledTasksPort } from '@/domains/conversation/features/run-scheduled-tasks';
import { createRunScheduledTasksPort } from './workflows/conversation-run-scheduled-tasks/orchestration/createRunScheduledTasksPort';
import { registerDecisionCardPort } from '@/domains/conversation/features/decision-cards/port';
import { createDecisionCardPort } from './workflows/conversation-decision-cards/orchestration/createDecisionCardPort';
import { registerRunCustomAgentsPort } from '@/domains/conversation/features/run-custom-agents';
import { createRunCustomAgentsPort } from './workflows/conversation-run-custom-agents/orchestration/createRunCustomAgentsPort';
import { registerUserAgentDirectoryPort } from '@/domains/conversation/features/user-agents';
import { createUserAgentDirectoryPort } from './workflows/user-agent-directory/orchestration/createUserAgentDirectoryPort';

const layoutStore = useLayoutStore();
// 整个应用共享一个悬停提示服务：任何带 data-linnya-tooltip 的元素（含图标按钮、编辑器工具条）都由它绘制。
useHoverTooltipService();
let disposeWindowCloseRequest = () => {};
ensureBuiltinRendererPluginsRegistered();
const enabledPluginsStore = useEnabledPluginsStore();
enabledPluginsStore.seedFromRegisteredRendererPlugins();
registerWorkspaceNavigationPort(createWorkspaceNavigation());
registerWorkspaceContextPort(createWorkspaceContext());
registerWorkspaceDocumentExportPort(createWorkspaceDocumentExport());
registerMarkdownClipboardHtmlPort(createMarkdownClipboardHtml());
registerWorkspaceReferenceContentPort(createWorkspaceReferenceContent());
registerWorkspaceMutationEffectsPort(createWorkspaceMutationEffects());
const workspaceNodeDeletion = createWorkspaceNodeDeletion();
registerWorkspaceNodeDeletionPort(workspaceNodeDeletion);
registerWorkspaceNodeTransferPort(createWorkspaceNodeTransfer());
registerDocumentSurfaceRuntimePort(createDocumentSurfaceRuntime());
registerMarkdownDocumentEditorRuntimePort(createMarkdownDocumentEditorRuntime());
registerConversationResourceLinkPort(createConversationResourceLinkPort());
registerDocumentTypePresentationPort({ readIcon: readDocumentTypeIcon, readPreviewComponent: readDocumentTypePreviewComponent, readRecoveryAction: readDocumentTypeRecoveryAction });
registerRunDocumentChangesPort(createRunDocumentChangesPort());
registerRunScheduledTasksPort(createRunScheduledTasksPort());
registerDecisionCardPort(createDecisionCardPort());
registerRunCustomAgentsPort(createRunCustomAgentsPort());
registerUserAgentDirectoryPort(createUserAgentDirectoryPort());
useWorkspaceVfsRuntimeContextSync();
useProjectDocumentSurfacePreparation();
useWorkspaceMutationSubscription();
useActiveDocumentPluginAvailabilityGuard();
const unsubscribePluginChanges = enabledPluginsStore.subscribeToBackendChanges({
  async afterRefresh() {
    console.info('[App.vue] plugin-runtime-change-sync-start', {
      enabledPluginIds: Array.from(enabledPluginsStore.enabledPluginIds),
      pluginStates: enabledPluginsStore.states,
      registryBeforeLoad: describeRendererPluginRegistryForDiagnostics(),
    });
    await loadRuntimeRendererPlugins();
    await syncFileManagerHandlers(enabledPluginsStore.enabledPluginIds);
    const currentProjectId = useNavigationScope().currentProjectId;
    if (layoutStore.state.sidebarMode === 'files' && currentProjectId) {
      await workspaceNodeDeletion.ensureProjectPageSelection(currentProjectId);
    }
    console.info('[App.vue] plugin-runtime-change-sync-success', {
      enabledPluginIds: Array.from(enabledPluginsStore.enabledPluginIds),
      registryAfterLoad: describeRendererPluginRegistryForDiagnostics(),
      loader: getRuntimeRendererPluginLoaderDiagnostics(),
    });
  },
});
// 用户从加载失败提示重试：重新提交一次完整插件快照，再按启用态同步文件处理器。
async function retryRendererPluginLoad() {
  await loadRuntimeRendererPlugins();
  await syncFileManagerHandlers(enabledPluginsStore.enabledPluginIds);
  console.info('[App.vue] plugin-runtime-retry-complete', {
    registryAfterLoad: describeRendererPluginRegistryForDiagnostics(),
    loader: getRuntimeRendererPluginLoaderDiagnostics(),
  });
}
useRendererPluginLoadFailureNotice(retryRendererPluginLoad);
const scene = computed(() => layoutStore.state.scene);
const isWorkspaceStageView = computed(() => scene.value.kind === 'workspace');
const isKnowledgeBaseView = computed(() => scene.value.kind === 'knowledge-base');
const isPluginStoreView = computed(() => scene.value.kind === 'plugin-store');
const projectOverviewProjectId = computed(() => (
  scene.value.kind === 'project-overview' ? scene.value.projectId : null
));
const workbenchScene = computed(() => (scene.value.kind === 'workbench' ? scene.value : null));
const scheduledTasksScene = computed(() => (scene.value.kind === 'scheduled-tasks' ? scene.value : null));
const customAgentsScene = computed(() => (scene.value.kind === 'custom-agents' ? scene.value : null));
// 浮动工具条仅服务于编辑器选区；在首次打开 Markdown 编辑器时再加载并常驻，避免首屏拉入编辑器依赖与 CSS。
const shouldMountFloatingToolbar = ref(false);
watch(
  () => layoutStore.state.activeDocument?.type === 'editor',
  (isEditorActive) => {
    if (isEditorActive) shouldMountFloatingToolbar.value = true;
  },
  { immediate: true },
);

// 初始状态检查
console.log('[App.vue] Initializing with scene:', scene.value.kind);

// 新增：在组件挂载后设置IPC监听
onMounted(async () => {
  console.log('[App.vue] 组件已挂载，准备设置更新检测');
  console.log('[App.vue] 当前场景:', scene.value.kind);
  initFileManager();

  const windowCloseApiAvailable = window.electronAPI
    && typeof window.electronAPI.onWindowCloseRequest === 'function'
    && typeof window.electronAPI.markWindowCloseRendererReady === 'function'
    && typeof window.electronAPI.completeWindowClosePreparation === 'function';
  if (windowCloseApiAvailable) {
    // 关闭协议不能等待插件初始化；插件加载卡住时，用户仍必须能保存当前状态并安全退出。
    disposeWindowCloseRequest = window.electronAPI.onWindowCloseRequest(async (request) => {
      console.log('[App.vue] 收到窗口关闭请求');
      const result = await prepareWindowClose({
        requestSave: () => saveBeforeAction('before-unload'),
        reportUnexpectedFailure: (error) => {
          console.error('[App.vue] 窗口关闭前保存发生未预期异常:', error);
        },
      });
      console.log(result === 'ready'
        ? '[App.vue] 窗口关闭准备完成'
        : '[App.vue] 保存失败，保持窗口打开');
      window.electronAPI.completeWindowClosePreparation(request.request_id, result);
    });
    window.electronAPI.markWindowCloseRendererReady();
  } else {
    console.error('[App.vue] 窗口关闭协议不可用，renderer 不会声明就绪');
  }
  
  await trackInitialDocumentRegistration(initializeDocumentPlugins());
  await logBackendPluginDiagnostics();
});

// 后端插件诊断只进排查日志：启动时在插件加载之后读一次，渲染端不保存，插件变更后也不再读。
// 读失败只打日志，不能影响已经加载的插件。
async function logBackendPluginDiagnostics() {
  const pluginsApi = window.electronAPI?.plugins;
  if (!pluginsApi) return;
  try {
    console.info('[App.vue] plugin-runtime-diagnostics-loaded', {
      result: await pluginsApi.diagnostics(),
    });
  } catch (error) {
    console.warn('[App.vue] plugin-runtime-diagnostics-read-failed', { error });
  }
}

async function initializeDocumentPlugins() {
  // 中文说明：必须先读取后端插件启用态，再按这份启用态加载 renderer contribution。
  // 反过来会让“后端已启用、前端未注册”的状态变得难以判断。
  try {
    console.info('[App.vue] plugin-runtime-init-start', {
      registryBeforeInit: describeRendererPluginRegistryForDiagnostics(),
    });
    await enabledPluginsStore.initialize();
    console.info('[App.vue] plugin-runtime-state-loaded', {
      enabledPluginIds: Array.from(enabledPluginsStore.enabledPluginIds),
      pluginStates: enabledPluginsStore.states,
    });
    await loadRuntimeRendererPlugins();
    console.info('[App.vue] plugin-runtime-renderer-loaded', {
      registryAfterLoad: describeRendererPluginRegistryForDiagnostics(),
      loader: getRuntimeRendererPluginLoaderDiagnostics(),
    });
    await syncFileManagerHandlers(enabledPluginsStore.enabledPluginIds);
    // 启动时即使恢复到文件视图，也不自动打开页面或文件空态：右栏默认收起，由用户点文件再打开。
    console.info('[App.vue] plugin-runtime-init-success', {
      enabledPluginIds: Array.from(enabledPluginsStore.enabledPluginIds),
      registryAfterInit: describeRendererPluginRegistryForDiagnostics(),
    });
  } catch (error) {
    console.error('[App.vue] plugin-runtime-init-failed', {
      error,
      enabledPluginIds: Array.from(enabledPluginsStore.enabledPluginIds),
      pluginStates: enabledPluginsStore.states,
      registry: describeRendererPluginRegistryForDiagnostics(),
      loader: getRuntimeRendererPluginLoaderDiagnostics(),
    });
  }
}

onBeforeUnmount(() => {
  disposeWindowCloseRequest();
  disposeWindowCloseRequest = () => {};
  unsubscribePluginChanges();
});

onUnmounted(() => {
  // 等全部子组件完成卸载后再释放内置端口与平台插件，避免子组件卸载钩子读到未注册端口。
  disposeBuiltinRendererPlugins();
});
</script>

<template>
  <CommandApprovalPageOwner />
  <AppLayout>
    <!-- 页面组件负责组装领域组件，App.vue 只根据 layout scene 做顶层分发 -->
    <WorkspaceStage v-if="isWorkspaceStageView" />
    <KnowledgeBasePage v-else-if="isKnowledgeBaseView" />
    <PluginStorePage v-else-if="isPluginStoreView" />
    <ProjectOverviewPage v-else-if="projectOverviewProjectId" :project-id="projectOverviewProjectId" />
    <ScheduledTasksPage
      v-else-if="scheduledTasksScene"
      :scene="scheduledTasksScene"
    />
    <WorkbenchPage v-else-if="workbenchScene" :scene="workbenchScene" />
    <CustomAgentsPage
      v-else-if="customAgentsScene"
      :scene="customAgentsScene"
    />
  </AppLayout>
  <FloatingToolbarContainer v-if="shouldMountFloatingToolbar" />
  <WindowCloseDecisionHost />
</template>
