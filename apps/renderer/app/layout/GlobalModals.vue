<!--
  全局模态框容器组件
  
  职责：
  - 集中管理所有 Teleport 到 body 的模态框
  - 包含设置、知识库、导出设置、更新对话框等
  - 包含查找替换面板和 Citation 浮层
-->
<template>
  <!--
    设置弹窗单独 Teleport，且只在打开期间挂载：每次打开都追加到 body 末尾。
    设置常从别的弹窗里打开（知识库上传缺嵌入模型、解析设置选图谱模型），两者同为 modal 层，
    视觉前后只看 DOM 顺序；若和下面的全局容器共用一个 Teleport，设置会永远排在插件弹窗之前被盖住。
  -->
  <Teleport
    v-if="settingsModalPresence.retained.value"
    to="body"
  >
    <Transition
      name="settings-modal-fade"
      appear
      @after-leave="settingsModalPresence.onAfterLeave"
    >
      <SettingsModal v-if="uiStore.settingsModalVisible" />
    </Transition>
  </Teleport>

  <Teleport to="body">

    <!-- 导出设置模态框 -->
    <ExportSettingsModal />
    
    <!-- 更新对话框 -->
    <UpdateRestartConfirmDialog />

    <!-- 查找替换面板（按首次打开延迟加载，避免首屏入口带入编辑器域） -->
    <FindReplacePanel v-if="hasOpenedFindReplace" />

    <!-- Citation 引用面板（Phase 2 新增） -->
    <CitationPanel v-if="hasOpenedCitationPanel" />

    <!-- Citation Popover（Phase 3 新增） -->
    <CitationPopover
      v-if="hasOpenedCitationPopover"
      :visible="citationStore.popoverVisible"
      :citation-id="citationStore.popoverCitation?.citationId || ''"
      :source-id="citationStore.popoverCitation?.sourceId || ''"
      :source-type="citationStore.popoverCitation?.sourceType || 'manual'"
      :source-available="Boolean(applicationSurface?.contribution.openSource)"
      :source-unavailable-reason="layoutMessage('layout.knowledgeSource.unavailable')"
      :title="citationStore.popoverCitation?.title || ''"
      :snippet="citationStore.popoverCitation?.snippet || ''"
      :snippets="citationStore.popoverCitation?.snippets"
      :authors="citationStore.popoverCitation?.authors"
      :date="citationStore.popoverCitation?.date"
      :url="citationStore.popoverCitation?.url"
      :anchor="citationStore.popoverAnchor"
      :pinned="citationStore.popoverPinned"
      @close="citationStore.closePopover"
      @edit="handleCitationEdit"
      @jump-to-source="handleJumpToSource"
    />

    <!-- Citation EditPanel（Phase 3 新增） -->
    <CitationEditPanel
      v-if="hasOpenedCitationEditPanel"
      :visible="citationStore.editPanelVisible"
      :citation-id="citationStore.editPanelCitation?.citationId || ''"
      :source-id="citationStore.editPanelCitation?.sourceId || ''"
      :source-type="citationStore.editPanelCitation?.sourceType || 'manual'"
      :initial-data="citationStore.editPanelCitation"
      @close="citationStore.closeEditPanel"
      @saved="handleCitationSaved"
    />

    <WorkbenchBatchConfirmation />

    <!-- 全局确认对话框（替代 window.confirm，避免 Windows 下焦点丢失问题） -->
    <AlertDialog
      :visible="confirmDialogState.visible"
      :title="confirmDialogState.title"
      :message="confirmDialogState.message"
      :sections="confirmDialogState.sections"
      :risk-message="confirmDialogState.riskMessage"
      :isConfirmation="true"
      :confirmText="confirmDialogState.confirmText"
      :cancelText="confirmDialogState.cancelText"
      :width="confirmDialogState.width"
      :isDangerousAction="confirmDialogState.isDangerousAction"
      :closeIsCancel="true"
      @confirm="resolveConfirmDialog"
      @cancel="cancelConfirmDialog"
      @close="cancelConfirmDialog"
    />

    <component
      v-if="applicationSurface?.contribution.globalModalComponent"
      :is="applicationSurface.contribution.globalModalComponent"
      :key="`${applicationSurface.pluginId}:${navigationScope.currentProjectId ?? 'linnya-assistant'}`"
    />

    <ProjectKnowledgeBaseModal
      :is-visible="projectKnowledgeBaseModalStore.visible"
      :project-id="projectKnowledgeBaseModalStore.projectId"
      :project-name="projectKnowledgeBaseModalStore.projectName"
      @close="projectKnowledgeBaseModalStore.close"
    />

    <ProjectInboxSettingsModalHost v-if="hasOpenedInboxSettings" />
  </Teleport>
</template>

<script setup lang="ts">
import { defineAsyncComponent, onBeforeUnmount, ref, watch } from 'vue';
import { useApplicationSurface } from '@/app/plugins/composables';
import { useLayoutStore } from '@/app/layout/store/layoutStore';
import { useNotificationStore } from '@/app/notification';
import { useEnabledPluginsStore } from '@/app/plugins/enabledPluginsStore';
import { useLayoutLocalization } from '@/app/layout/composables/useLayoutLocalization';
import { useUIStore } from '@/shared/stores/ui';
import { useNavigationScope } from '@/app/navigation';
import { getWorkspaceNavigationPort } from '@/shared/ports/workspaceNavigationPort';
import { SettingsModal } from '@/domains/settings';
import { ExportSettingsModal } from '@/domains/workspace/features/import-export';
import { useProjectKnowledgeBaseModalStore } from '@/domains/workspace/features/project-overview/store/projectKnowledgeBaseModalStore';
import ProjectKnowledgeBaseModal from '@/domains/workspace/features/project-overview/ui/ProjectKnowledgeBaseModal.vue';
import WorkbenchBatchConfirmation from '@/app/workflows/workbench/ui/WorkbenchBatchConfirmation.vue';
import { useInboxSettingsModalStore } from '@/domains/inbox';
const ProjectInboxSettingsModalHost = defineAsyncComponent(
  () => import('@/app/workflows/inbox/ui/ProjectInboxSettingsModalHost.vue'),
);
import UpdateRestartConfirmDialog from '@/app/update/ui/UpdateRestartConfirmDialog.vue';
import { useFindReplaceStore } from '@/domains/editor/features/FindReplace/store/useFindReplaceStore';
import { useCitationPanelStore } from '@/domains/editor/features/citation/store/useCitationPanelStore';
const FindReplacePanel = defineAsyncComponent(
  () => import('@/domains/editor/features/FindReplace/ui/FindReplacePanel.vue'),
);
const CitationPanel = defineAsyncComponent(
  () => import('@/domains/editor/features/citation/ui/CitationPanel.vue'),
);
const CitationPopover = defineAsyncComponent(
  () => import('@/domains/editor/features/citation/ui/CitationPopover.vue'),
);
const CitationEditPanel = defineAsyncComponent(
  () => import('@/domains/editor/features/citation/ui/CitationEditPanel.vue'),
);
import { AlertDialog, useModalPresence } from '@linnya/renderer-ui';
import {
  cancelConfirmDialog,
  confirmDialogState,
  resolveConfirmDialog,
} from '@/shared/composables/confirmDialog';

const uiStore = useUIStore();
// 离场动画结束前保持 Teleport 挂载，关闭仍有淡出。
const settingsModalPresence = useModalPresence(() => (uiStore.settingsModalVisible ? true : null));
const findReplaceStore = useFindReplaceStore();
const citationStore = useCitationPanelStore();
const hasOpenedFindReplace = ref(false);
const hasOpenedCitationPanel = ref(false);
const hasOpenedCitationPopover = ref(false);
const hasOpenedCitationEditPanel = ref(false);
watch(() => findReplaceStore.isPanelVisible, (visible) => { if (visible) hasOpenedFindReplace.value = true; }, { immediate: true });
watch(() => citationStore.visible, (visible) => { if (visible) hasOpenedCitationPanel.value = true; }, { immediate: true });
watch(() => citationStore.popoverVisible, (visible) => { if (visible) hasOpenedCitationPopover.value = true; }, { immediate: true });
watch(() => citationStore.editPanelVisible, (visible) => { if (visible) hasOpenedCitationEditPanel.value = true; }, { immediate: true });
const projectKnowledgeBaseModalStore = useProjectKnowledgeBaseModalStore();
const inboxSettingsModalStore = useInboxSettingsModalStore();
const hasOpenedInboxSettings = ref(false);
watch(() => inboxSettingsModalStore.visible, (visible) => { if (visible) hasOpenedInboxSettings.value = true; }, { immediate: true });
const navigationScope = useNavigationScope();
const navigation = getWorkspaceNavigationPort();
const applicationSurface = useApplicationSurface('knowledge-base');
const layoutStore = useLayoutStore();
const notifications = useNotificationStore();
const enabledPlugins = useEnabledPluginsStore();
const { layoutMessage } = useLayoutLocalization();
let sourceNavigation: AbortController | null = null;
function cancelSourceNavigation() { sourceNavigation?.abort(); sourceNavigation = null; }
onBeforeUnmount(cancelSourceNavigation);
watch([applicationSurface, () => enabledPlugins.hasLoaded], ([surface, hasLoaded]) => {
  cancelSourceNavigation();
  if (hasLoaded && !surface) {
    projectKnowledgeBaseModalStore.close();
    if (layoutStore.state.scene.kind === 'knowledge-base') {
      void navigation.openWorkspace(navigationScope.currentScope);
    }
  }
}, { immediate: true });
watch(() => navigationScope.currentScope, cancelSourceNavigation);
watch(() => layoutStore.state.scene.kind, scene => { if (scene !== 'knowledge-base') cancelSourceNavigation(); });

/**
 * 处理编辑引用
 */
async function handleCitationEdit(citationId: string, _sourceId: string) {
  const editor = uiStore.getEditor();
  if (!editor) return;

  const { getCitationByCitationId } = await import('@/domains/editor/features/citation/services/citationUpdateService');
  // 获取引用数据
  const citation = getCitationByCitationId(editor.state.doc, citationId);
  if (citation) {
    citationStore.openEditPanel(citation);
  }
}

/**
 * 处理跳转到来源
 */
async function handleJumpToSource(sourceId: string) {
  const surface = applicationSurface.value;
  if (!surface?.contribution.openSource) return;
  const citation = citationStore.popoverCitation;
  const target = Object.freeze({
    sourceId,
    containerId: citation?.kbId ?? undefined,
    projectId: navigationScope.currentProjectId,
  });
  cancelSourceNavigation();
  const controller = new AbortController();
  sourceNavigation = controller;
  citationStore.closePopover();
  try {
    // 途中又点了别处（包括再次打开知识库）时，这次跳转不再改动页面。
    if (!await navigation.openKnowledgeBase()) return;
    if (controller.signal.aborted || applicationSurface.value !== surface) return;
    await surface.contribution.openSource(target, controller.signal);
  } catch (error) {
    if (!controller.signal.aborted) {
      console.error('[GlobalModals] 来源跳转失败:', error);
      notifications.show(error instanceof Error ? error.message : layoutMessage('layout.knowledgeSource.openFailed'), 'error');
    }
  } finally {
    if (sourceNavigation === controller) sourceNavigation = null;
  }
}

/**
 * 处理引用保存完成
 */
function handleCitationSaved(count: number) {
  console.log(`[GlobalModals] 已更新 ${count} 处引用`);
}
</script>
