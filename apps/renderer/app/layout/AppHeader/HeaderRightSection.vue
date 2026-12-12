<template>
  <div class="app-header-right" :style="appHeaderRightStyle">
    <section
      class="header-pane header-pane--main"
      :class="mainHeaderPaneClasses"
      :style="mainHeaderPaneStyle"
    >
      <DocumentTabStrip
        v-if="isDocumentInMainPane && activeDocumentProjectId"
        :project-id="activeDocumentProjectId"
      />
      <div
        v-else-if="mainHeaderBreadcrumbSegments.length > 0"
        class="header-pane__title"
        :title="mainHeaderTitle"
      >
        <template v-for="(segment, index) in mainHeaderBreadcrumbSegments" :key="`main-${index}`">
          <button
            v-if="isMainParentConversationSegment(index)"
            class="breadcrumb-segment breadcrumb-segment--parent-action"
            type="button"
            :aria-label="conversationMessage('conversation.tool.subrunDetail.back')"
            @click="requestSubrunDetailReturnToParent"
          >
            {{ segment }}
          </button>
          <span v-else class="breadcrumb-segment">{{ segment }}</span>
          <span v-if="index < mainHeaderBreadcrumbSegments.length - 1" class="breadcrumb-separator" aria-hidden="true">/</span>
        </template>
      </div>
      <div class="header-pane__actions">
        <!-- 对话窗口操作：对话在中间时，历史、概览属于中间 pane。 -->
        <template v-if="isConversationInMainPane">
          <div
            v-if="canShowProjectConversationHistory"
            class="project-workspace-actions"
          >
            <HoverTooltip
              :text="layoutMessage('layout.header.newConversation')"
              placement="bottom"
            >
              <IconButton
                :label="layoutMessage('layout.header.newConversation')"
                :tooltip="false"
                class="project-workspace-action"
                @click="handleStartNewConversation"
              >
                <AddIcon class="project-workspace-action-icon" />
              </IconButton>
            </HoverTooltip>
            <HoverTooltip
              :text="layoutMessage('layout.header.history')"
              placement="bottom"
            >
              <IconButton
                :label="layoutMessage('layout.header.history')"
                :tooltip="false"
                class="project-workspace-action"
                ref="historyToolButton"
                :active="showHistoryDropdown"
                @click="handleOpenProjectHistory"
              >
                <HistoryIcon class="project-workspace-action-icon" />
              </IconButton>
            </HoverTooltip>
          </div>
        </template>

        <!-- 对话工具组只保留 timeline；审阅归属 editor 文档工具。 -->
        <div v-if="isConversationInMainPane" class="global-tool-actions">
          <HoverTooltip
            :text="timelineButtonTooltip"
            placement="bottom"
          >
            <IconButton
              :label="timelineButtonTooltip"
              :tooltip="false"
              class="project-workspace-action"
              :active="!isTimelineCollapsed"
              :disabled="!canToggleTimeline"
              @click="handleToggleTimeline"
            >
              <TimelineIcon class="project-workspace-action-icon" />
            </IconButton>
          </HoverTooltip>
        </div>

        <!-- 文档窗口操作：文档在中间时，这些按钮跟随中间 pane，并位于交换按钮左侧。 -->
        <template v-if="isDocumentInMainPane">
          <HoverTooltip
            v-if="hasStandaloneDocumentMenu"
            :text="layoutMessage('layout.header.moreMenu')"
            placement="bottom"
            :disabled="showDocMenu"
          >
            <IconButton
              :label="layoutMessage('layout.header.moreMenu')"
              :tooltip="false"
              class="project-workspace-action"
              ref="docMenuButton"
              @click.stop="toggleDocMenu"
            >
              <MoreIcon class="project-workspace-action-icon" direction="horizontal" />
            </IconButton>
          </HoverTooltip>


        </template>

        <!-- 交换位置属于中间窗口；右侧栏开关固定在最右侧，避免跟随中间 pane 边界漂移。 -->
        <div v-if="hasWorkspaceFileSurface" class="workspace-layout-actions">
          <HoverTooltip :text="swapPaneTooltip" placement="bottom">
            <IconButton
              :label="layoutMessage('layout.header.swapPanes')"
              :tooltip="false"
              class="project-workspace-action"
              @click="handleSwapWorkspacePanes"
            >
              <SwapPaneIcon class="project-workspace-action-icon" />
            </IconButton>
          </HoverTooltip>
        </div>
      </div>
    </section>

    <div
      v-if="shouldMountRightHeaderPane"
      class="header-pane header-pane--right"
      :class="rightHeaderPaneClasses"
      :style="rightHeaderPaneStyle"
    >
      <div
        class="header-pane__content"
        :style="rightHeaderPaneContentStyle"
      >
        <PaneDivider side="left" interaction-group="workspace-split" />

        <DocumentTabStrip
          v-if="isDocumentAssignedToRightPane && activeDocumentProjectId"
          :project-id="activeDocumentProjectId"
        />
        <div
          v-else-if="rightHeaderBreadcrumbSegments.length > 0"
          class="header-pane__title"
          :title="rightHeaderTitle"
        >
          <template v-for="(segment, index) in rightHeaderBreadcrumbSegments" :key="`right-${index}`">
            <button
              v-if="isRightParentConversationSegment(index)"
              class="breadcrumb-segment breadcrumb-segment--parent-action"
              type="button"
              :aria-label="conversationMessage('conversation.tool.subrunDetail.back')"
              @click="requestSubrunDetailReturnToParent"
            >
              {{ segment }}
            </button>
            <span v-else class="breadcrumb-segment">{{ segment }}</span>
            <span v-if="index < rightHeaderBreadcrumbSegments.length - 1" class="breadcrumb-separator" aria-hidden="true">/</span>
          </template>
        </div>

        <div class="header-pane__actions">
          <!-- 对话窗口操作：对话交换到右侧时，历史和时间轴跟随右 pane。 -->
          <div v-if="isConversationAssignedToRightPane" class="global-tool-actions">
            <HoverTooltip
              v-if="canShowProjectConversationHistory"
              :text="layoutMessage('layout.header.newConversation')"
              placement="bottom"
            >
              <IconButton
                :label="layoutMessage('layout.header.newConversation')"
                :tooltip="false"
                class="project-workspace-action"
                @click="handleStartNewConversation"
              >
                <AddIcon class="project-workspace-action-icon" />
              </IconButton>
            </HoverTooltip>
            <HoverTooltip
              v-if="canShowProjectConversationHistory"
              :text="layoutMessage('layout.header.history')"
              placement="bottom"
            >
              <IconButton
                :label="layoutMessage('layout.header.history')"
                :tooltip="false"
                class="project-workspace-action"
                ref="historyToolButton"
                :active="showHistoryDropdown"
                @click="handleOpenProjectHistory"
              >
                <HistoryIcon class="project-workspace-action-icon" />
              </IconButton>
            </HoverTooltip>
            <HoverTooltip
              :text="timelineButtonTooltip"
              placement="bottom"
            >
              <IconButton
                :label="timelineButtonTooltip"
                :tooltip="false"
                class="project-workspace-action"
                :active="!isTimelineCollapsed"
                :disabled="!canToggleTimeline"
                @click="handleToggleTimeline"
              >
                <TimelineIcon class="project-workspace-action-icon" />
              </IconButton>
            </HoverTooltip>
          </div>

          <!-- 文档窗口操作：文档在右侧时，审阅和文档菜单跟随右 pane。 -->
          <template v-if="isDocumentAssignedToRightPane">
            <HoverTooltip
              v-if="hasStandaloneDocumentMenu"
              :text="layoutMessage('layout.header.moreMenu')"
              placement="bottom"
              :disabled="showDocMenu"
            >
              <IconButton
                :label="layoutMessage('layout.header.moreMenu')"
                :tooltip="false"
                class="project-workspace-action"
                ref="docMenuButton"
                @click.stop="toggleDocMenu"
              >
                <MoreIcon class="project-workspace-action-icon" direction="horizontal" />
              </IconButton>
            </HoverTooltip>


          </template>
        </div>
      </div>
    </div>

    <div
      v-if="hasWorkspaceFileSurface"
      class="workspace-right-toggle"
      :style="workspaceRightToggleStyle"
    >
      <HoverTooltip :text="rightPaneToggleTooltip" placement="bottom">
        <IconButton
          :label="layoutMessage('layout.header.rightPane.toggle')"
          :tooltip="false"
          class="project-workspace-action"
          :disabled="!workspacePaneGeometry.canOccupyRightPane"
          @click="handleToggleWorkspaceRightPane"
        >
          <SidebarIcon class="project-workspace-action-icon project-workspace-action-icon--right-sidebar" />
        </IconButton>
      </HoverTooltip>
    </div>

    <Teleport to="body">
      <!-- 自绘面板用完整的共享过渡：从“更多”按钮右沿那个角长出来，翻到上方时换成下沿的角。 -->
      <DropdownTransition>
        <section
          v-if="activeHeaderTool"
          ref="headerToolPanelRef"
          class="header-tool-panel"
          :style="headerToolPanelStyle"
        >
          <header class="header-tool-panel__header">
            <span class="header-tool-panel__title">{{ activeHeaderToolTitle }}</span>
            <div class="header-tool-panel__actions">
              <IconButton
                :label="layoutMessage('layout.header.panel.close')"
                size="md"
                @click="activeHeaderTool = null"
              >
                <CloseIcon />
              </IconButton>
            </div>
          </header>

          <div class="header-tool-panel__body">
            <ReviewSidebar v-if="activeHeaderTool === 'review'" />
          </div>
        </section>
      </DropdownTransition>
    </Teleport>

    <HistoryDropdown
      :is-visible="showHistoryDropdown"
      :button-ref="historyToolButtonRef"
      @close="showHistoryDropdown = false"
      @view-all="handleViewAllHistory"
    />

    <!-- 文档菜单 Teleport：触发按钮跟随文档 pane，菜单浮层统一挂到 body。 -->
    <Teleport to="body">
      <!-- 菜单表面挂载时自己播入场，外层只补共享退场；用 v-if 让每次打开都重新挂载、重新播入场。 -->
      <DropdownTransition leave-only>
        <div
          v-if="showDocMenu"
          ref="docMenuWrapperRef"
          class="app-header-doc-menu-wrapper"
          :style="docMenuStyle"
        >
          <CustomSelect
            :model-value="null"
            :options="combinedDocMenuOptions"
            :manual-mode="true"
            variant="minimal"
            :bordered="false"
            :external-trigger-ref="docMenuButtonRef"
            @update:model-value="handleDocMenuSelect"
            @close="showDocMenu = false"
          />
        </div>
      </DropdownTransition>
    </Teleport>

    <ReadingTypographyPanel
      v-if="hasOpenedReadingTypography"
      :open="showReadingTypography"
      :anchor="docMenuButtonRef"
      @close="showReadingTypography = false"
    />

    <DocumentHistoryPanel
      v-if="historyPanelShown"
      :key="historyPanelShown.documentId"
      :is-visible="historyPanelVisible"
      :document-id="historyPanelShown.documentId"
      :preview-component="historyPanelShown.previewComponent"
      :client-session-id="historyPanelShown.clientSessionId"
      :name-author="documentVersionAuthorName"
      @close="closeDocumentHistory"
      @after-leave="onHistoryPanelAfterLeave"
    />

    <DocumentBacklinksPanel
      v-if="backlinksPanelShown"
      :key="`${backlinksPanelShown.projectId}:${backlinksPanelShown.documentId}`"
      :is-visible="backlinksPanelVisible"
      :document-id="backlinksPanelShown.documentId"
      :project-id="backlinksPanelShown.projectId"
      :read-icon="readDocumentTypeIcon"
      :open-occurrence="openDocumentOccurrence"
      @close="showDocumentBacklinks = false"
      @after-leave="onBacklinksPanelAfterLeave"
    />

    <!-- Windows 窗口控制按钮 -->
    <div v-if="!isMac" class="window-controls windows-controls">
      <button
        class="control-button minimize-button"
        @click="handleWindowAction('minimize')"
        :data-linnya-tooltip="layoutMessage('layout.header.window.minimize')"
        :aria-label="layoutMessage('layout.header.window.minimize')"
      >
        <WindowActionIcon action="minimize" />
      </button>
      <button
        class="control-button maximize-button"
        @click="handleWindowAction('maximize')"
        :data-linnya-tooltip="layoutMessage('layout.header.window.maximizeRestore')"
        :aria-label="layoutMessage('layout.header.window.maximizeRestore')"
      >
        <WindowActionIcon action="maximize" :isMaximized="isWindowMaximized" />
      </button>
      <button
        class="control-button close-button"
        @click="handleWindowAction('close')"
        :data-linnya-tooltip="layoutMessage('layout.header.panel.close')"
        :aria-label="layoutMessage('layout.header.panel.close')"
      >
        <CloseIcon />
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, defineAsyncComponent, onBeforeUnmount, onMounted, ref, watch, type CSSProperties } from 'vue';
import { useUIStore } from '@/shared/stores/ui';
import { useLayoutStore } from '@/app/layout/store/layoutStore';
import { useNavigationScope } from '@/app/navigation';
import { useFileStore } from '@/app/active-document';
import { getWorkspaceNavigationPort } from '@/shared/ports/workspaceNavigationPort';
import { useWorkspacePaneGeometry } from '@/app/layout/composables/useWorkspacePaneGeometry';
import { useWorkspaceTree } from '@/domains/workspace/tree';
import { freezeWorkspaceDocumentActionContext } from '@/app/plugins/orchestration/workspaceDocumentActionContext';
import { selectDocumentAction } from '@/app/plugins/orchestration/selectDocumentAction';
import type { DocumentActionMenuContext } from '@/app/plugins/types';
import { useDocumentActionMenu, useDocumentTypeAvailabilityByActiveType } from '@/app/plugins/composables';
import { DocumentBacklinksPanel, useBacklinksMessages } from '@/domains/document-references';
import { readDocumentTypeIcon } from '@/app/plugins/documentTypePresentation';
import type { DocumentOccurrenceJump } from '@/domains/editor/features/document-references/definitions/documentOccurrenceJump';
import { DocumentHistoryPanel, useHistoryMessages } from '@/domains/document-history';
import { getDocumentTypeByActiveType, getDocumentTypeByNodeType } from '@/app/plugins/registry';
import type { DocumentActionMenuOptionValue } from '@/app/plugins/types';
import { CustomSelect, DropdownTransition, HoverTooltip, IconButton, useAnchoredPosition, useModalPresence, type CustomSelectOption, type IconButtonExposed } from '@linnya/renderer-ui';
import { resolveWorkspaceNodeDisplayName } from '@/domains/workspace/functions/resolveWorkspaceNodeDisplayName';
import { WindowActionIcon } from '@linnya/renderer-ui/icons';
import { CloseIcon } from '@linnya/renderer-ui/icons';
import { MoreIcon } from '@linnya/renderer-ui/icons';
import { AddIcon } from '@linnya/renderer-ui/icons';
import { HistoryIcon } from '@linnya/renderer-ui/icons';
import { SwapPaneIcon } from '@linnya/renderer-ui/icons';
import { SidebarIcon } from '@linnya/renderer-ui/icons';
import { TimelineIcon } from '@linnya/renderer-ui/icons';
const ReviewSidebar = defineAsyncComponent(
  () => import('@/domains/editor/features/Review/ui/ReviewSidebar.vue'),
);
const ReadingTypographyPanel = defineAsyncComponent(
  () => import('@/domains/editor/features/reading-typography/ui/ReadingTypographyPanel.vue'),
);
import HistoryDropdown from '@/domains/conversation/history/components/HistoryDropdown.vue';
import PaneDivider from '@/app/layout/components/PaneDivider.vue';
import DocumentTabStrip from './DocumentTabStrip.vue';
import { useAssistantStore } from '@/domains/conversation/store/assistantStore';
import {
  requestSubrunDetailReturnToParent,
  useSubrunDetailSurfaceScope,
} from '@/domains/conversation/features/subrun-detail/store/subrunDetailSurfaceStore';
import { useConversationLocalization } from '@/domains/conversation/ui/useConversationLocalization';
import { computeHeaderPaneGeometry } from '@/app/layout/functions/headerPaneGeometry';
import { revealSidebarConversationHistory } from '@/app/layout/orchestration/revealSidebarConversationHistory';
import { useDocumentHistoryPanel } from '@/app/layout/composables/useDocumentHistoryPanel';
import { useDocumentVersionAuthorName } from '@/app/workflows/actor-names/useActorDisplayNames';
import { useLayoutLocalization } from '@/app/layout/composables/useLayoutLocalization';
import { projectConversationHeaderBreadcrumbSegments } from '@/domains/conversation/functions/conversationTitlePresentation';
import { startDraftConversation } from '@/domains/conversation/services/orchestration/startDraftConversation';

const props = defineProps<{
  isMac: boolean;
  isWindowMaximized: boolean;
  updateEntryWidth: number;
  hasRecordingControl: boolean;
}>();

const uiStore = useUIStore();
const layoutStore = useLayoutStore();
const assistantStore = useAssistantStore();
const subrunDetailScope = useSubrunDetailSurfaceScope();
const navigation = getWorkspaceNavigationPort();
const navigationScope = useNavigationScope();
const {
  geometry: workspacePaneGeometry,
  hasWorkspaceFileSurface,
  effectiveSidebarOccupiedWidth,
} = useWorkspacePaneGeometry();
const { layoutMessage } = useLayoutLocalization();
const { conversationMessage } = useConversationLocalization();
const scene = computed(() => layoutStore.state.scene);
const activeDocumentType = computed(() => layoutStore.state.activeDocument?.type ?? null);
const activeDocumentId = computed(() => layoutStore.state.activeDocument?.id ?? null);
const activeDocumentProjectId = computed(() => layoutStore.state.activeDocument?.projectId ?? null);
const documentAvailability = useDocumentTypeAvailabilityByActiveType(activeDocumentType);
const historyPreviewComponent = computed(() => documentAvailability.value?.state === 'enabled'
  ? documentAvailability.value.documentType.historyPreviewComponent : undefined);
const showDocumentBacklinks = ref(false);
const { message: backlinksMessage } = useBacklinksMessages();
// 会话属于实际打开的文档表面；确认期间固定它，不能把恢复计入后来切换的视图。
const {
  showDocumentHistory,
  historyClientSessionId,
  openDocumentHistory,
  closeDocumentHistory,
} = useDocumentHistoryPanel({
  activeDocumentId,
  historyPreviewComponent,
  readClientSessionId: (documentId) => {
    const availability = documentAvailability.value;
    return availability?.state === 'enabled'
      ? availability.documentType.historyClientSessionId?.(documentId)
      : undefined;
  },
  onOpen: () => { showDocMenu.value = false; },
});
const { message: historyMessage } = useHistoryMessages();
// 历史里“谁改的”与项目概览的来源列用同一套 Agent、插件名。
const documentVersionAuthorName = useDocumentVersionAuthorName();
// 历史与反向链接面板关闭后保留到离场动画结束再卸载；切换文档时离场的仍是原文档的面板。
const historyPanelTarget = computed(() => (
  showDocumentHistory.value && activeDocumentId.value && historyPreviewComponent.value
    ? {
        documentId: activeDocumentId.value,
        previewComponent: historyPreviewComponent.value,
        clientSessionId: historyClientSessionId.value,
      }
    : null
));
const {
  retained: historyPanelShown,
  visible: historyPanelVisible,
  onAfterLeave: onHistoryPanelAfterLeave,
} = useModalPresence(historyPanelTarget);
const backlinksPanelTarget = computed(() => (
  showDocumentBacklinks.value && activeDocumentId.value && navigationScope.currentProjectId
    ? { documentId: activeDocumentId.value, projectId: navigationScope.currentProjectId }
    : null
));
const {
  retained: backlinksPanelShown,
  visible: backlinksPanelVisible,
  onAfterLeave: onBacklinksPanelAfterLeave,
} = useModalPresence(backlinksPanelTarget);
const pluginDocumentActionMenu = useDocumentActionMenu(activeDocumentType);
watch([activeDocumentId, historyPreviewComponent], () => { showDocumentBacklinks.value = false; showDocMenu.value = false; });
const canShowProjectConversationHistory = computed(() => {
  return scene.value.kind === 'workspace' && navigationScope.currentProjectId !== null;
});
const isWorkspaceRightPaneVisible = computed(() => {
  return workspacePaneGeometry.value.rightPaneOccupiedWidth > 0;
});
const rightPaneToggleTooltip = computed(() => {
  if (!workspacePaneGeometry.value.canOccupyRightPane) {
    return layoutMessage('layout.header.rightPane.windowTooNarrow');
  }
  return isWorkspaceRightPaneVisible.value
    ? layoutMessage('layout.header.rightPane.collapse')
    : layoutMessage('layout.header.rightPane.expand');
});
const swapPaneTooltip = computed(() => {
  return layoutStore.state.layoutMode === 'chat-centric'
    ? layoutMessage('layout.header.swap.documentToMain')
    : layoutMessage('layout.header.swap.conversationToMain');
});
const fileStore = useFileStore();
const treeStore = useWorkspaceTree();

const rightPaneContentWidth = computed(() => {
  if (!hasWorkspaceFileSurface.value) return 0;
  return workspacePaneGeometry.value.rightPaneWidth;
});

const rightPaneFrameWidth = computed(() => {
  return workspacePaneGeometry.value.rightPaneOccupiedWidth;
});

const isDocumentInMainPane = computed(() => {
  return layoutStore.state.activeDocument !== null && layoutStore.state.layoutMode === 'editor-centric';
});
const isDocumentAssignedToRightPane = computed(() => {
  return layoutStore.state.activeDocument !== null && layoutStore.state.layoutMode === 'chat-centric';
});
const isFileSurfaceAssignedToRightPane = computed(() => {
  return hasWorkspaceFileSurface.value && layoutStore.state.layoutMode === 'chat-centric';
});
const isConversationInMainPane = computed(() => {
  return (
    scene.value.kind === 'workspace'
    && layoutStore.state.layoutMode === 'chat-centric'
  );
});
const isConversationAssignedToRightPane = computed(() => {
  return (
    scene.value.kind === 'workspace'
    && hasWorkspaceFileSurface.value
    && layoutStore.state.layoutMode === 'editor-centric'
  );
});
const shouldMountRightHeaderPane = computed(() => {
  return isFileSurfaceAssignedToRightPane.value || isConversationAssignedToRightPane.value;
});
const shouldShowRightHeaderPane = computed(() => rightPaneFrameWidth.value > 0);

const headerPaneGeometry = computed(() => computeHeaderPaneGeometry({
  isMac: props.isMac,
  isWindowMaximized: props.isWindowMaximized,
  sidebarOccupiedWidth: effectiveSidebarOccupiedWidth.value,
  updateEntryWidth: props.updateEntryWidth,
  hasRecordingControl: props.hasRecordingControl,
  rightPaneWidth: rightPaneFrameWidth.value,
}));

const appHeaderRightStyle = computed<CSSProperties>(() => ({
  '--app-header-trailing-chrome-width': `${headerPaneGeometry.value.trailingChromeWidth}px`,
}));

const mainHeaderPaneStyle = computed<CSSProperties>(() => ({
  left: `${headerPaneGeometry.value.mainPaneLeft}px`,
  right: `${headerPaneGeometry.value.mainPaneRight}px`,
}));

const rightHeaderPaneStyle = computed<CSSProperties>(() => ({
  right: `${headerPaneGeometry.value.rightPaneRight}px`,
  width: `${headerPaneGeometry.value.rightPaneWidth}px`,
}));

const rightHeaderPaneContentStyle = computed<CSSProperties>(() => ({
  width: `${rightPaneContentWidth.value}px`,
}));

const mainHeaderPaneClasses = computed(() => ({
  'header-pane--rightmost': hasWorkspaceFileSurface.value && !shouldShowRightHeaderPane.value,
}));

const rightHeaderPaneClasses = computed(() => ({
  'header-pane--rightmost': hasWorkspaceFileSurface.value,
  'header-pane--visible': shouldShowRightHeaderPane.value,
}));

const workspaceRightToggleStyle = computed<CSSProperties>(() => ({
  right: `calc(${headerPaneGeometry.value.trailingChromeWidth}px + var(--app-header-edge-inset))`,
}));

const conversationBreadcrumbSegments = computed(() => {
  return projectConversationHeaderBreadcrumbSegments({
    conversation: assistantStore.activeConversation,
    subrunTitle: subrunDetailScope.value?.description ?? null,
  });
});

/** 文档所在的 pane 显示标签栏，面包屑只剩对话。 */
const mainHeaderBreadcrumbSegments = computed(() => {
  if (isConversationInMainPane.value) {
    return conversationBreadcrumbSegments.value;
  }
  return [];
});

const rightHeaderBreadcrumbSegments = computed(() => {
  if (isConversationAssignedToRightPane.value) {
    return conversationBreadcrumbSegments.value;
  }
  return [];
});

const mainHeaderTitle = computed(() => mainHeaderBreadcrumbSegments.value.join(' / '));
const rightHeaderTitle = computed(() => rightHeaderBreadcrumbSegments.value.join(' / '));

function isMainParentConversationSegment(index: number): boolean {
  return index === 0 && isConversationInMainPane.value && subrunDetailScope.value !== null;
}

function isRightParentConversationSegment(index: number): boolean {
  return index === 0 && isConversationAssignedToRightPane.value && subrunDetailScope.value !== null;
}

type HeaderTool = 'review';

const activeHeaderTool = ref<HeaderTool | null>(null);
const showHistoryDropdown = ref(false);
const historyToolButton = ref<IconButtonExposed | null>(null);
const historyToolButtonRef = computed<HTMLElement | null>(() => historyToolButton.value?.element ?? null);
const headerToolPanelRef = ref<HTMLElement | null>(null);
const canToggleTimeline = computed(() => assistantStore.hasRenderableMessages);
const isTimelineCollapsed = computed(() => assistantStore.isTimelineCollapsed);
const timelineButtonTooltip = computed(() => {
  if (!canToggleTimeline.value) {
    return layoutMessage('layout.header.timeline.empty');
  }
  return isTimelineCollapsed.value
    ? layoutMessage('layout.header.timeline.expand')
    : layoutMessage('layout.header.timeline.collapse');
});

const activeHeaderToolTitle = computed(() => {
  return layoutMessage('layout.header.review');
});

const currentHeaderToolButton = computed(() => {
  if (activeHeaderTool.value === 'review') {
    return docMenuButtonRef.value;
  }
  return null;
});

const handleToggleTimeline = () => {
  if (!canToggleTimeline.value) return;
  assistantStore.toggleTimelineCollapsed();
};

const handleHeaderToolOutsidePointerDown = (event: PointerEvent) => {
  if (!activeHeaderTool.value) return;
  const target = event.target;
  if (!(target instanceof Node)) return;
  if (headerToolPanelRef.value?.contains(target)) return;
  if (historyToolButtonRef.value?.contains(target)) return;
  if (docMenuButtonRef.value?.contains(target)) return;
  activeHeaderTool.value = null;
};

const handleHeaderToolKeydown = (event: KeyboardEvent) => {
  if (event.key === 'Escape' && (activeHeaderTool.value || showHistoryDropdown.value)) {
    activeHeaderTool.value = null;
    showHistoryDropdown.value = false;
  }
};

watch(
  () => scene.value.kind,
  (sceneKind) => {
    if (sceneKind !== 'workspace') {
      activeHeaderTool.value = null;
      showHistoryDropdown.value = false;
    }
  }
);

onMounted(() => {
  document.addEventListener('pointerdown', handleHeaderToolOutsidePointerDown, true);
  document.addEventListener('keydown', handleHeaderToolKeydown);
});

onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', handleHeaderToolOutsidePointerDown, true);
  document.removeEventListener('keydown', handleHeaderToolKeydown);
});

const handleOpenProjectHistory = () => {
  activeHeaderTool.value = null;
  showHistoryDropdown.value = !showHistoryDropdown.value;
};

const handleStartNewConversation = () => {
  activeHeaderTool.value = null;
  showHistoryDropdown.value = false;
  startDraftConversation(navigationScope.currentScope);
};

const handleViewAllHistory = async () => {
  showHistoryDropdown.value = false;
  activeHeaderTool.value = null;

  const projectId = navigationScope.currentProjectId;
  try {
    await revealSidebarConversationHistory(
      projectId ? { kind: 'project', projectId } : navigationScope.currentScope,
    );
  } catch (error) {
    console.warn('[HeaderRightSection] 跳转左侧历史对话已取消：', error);
  }
};

const handleSwapWorkspacePanes = () => {
  navigation.toggleWorkspacePanePlacement();
};

const handleToggleWorkspaceRightPane = () => {
  if (!workspacePaneGeometry.value.canOccupyRightPane) return;
  navigation.toggleWorkspaceRightPaneVisibility();
};

// ==================== 文档级“更多”菜单状态 ====================

// 是否显示文档菜单
const showDocMenu = ref(false);
// “阅读排版”浮层：从文档菜单打开，挂在同一个“更多”按钮下。
const showReadingTypography = ref(false);
const hasOpenedReadingTypography = ref(false);
watch(showReadingTypography, (open) => {
  if (open) hasOpenedReadingTypography.value = true;
});
async function openDocumentOccurrence(jump: DocumentOccurrenceJump) {
  const { openDocumentOccurrence: openOccurrence } = await import(
    '@/domains/editor/features/document-references/orchestration/openDocumentReferenceTarget'
  );
  return openOccurrence(jump);
}
// “更多”按钮引用
const docMenuButton = ref<IconButtonExposed | null>(null);
const docMenuButtonRef = computed<HTMLElement | null>(() => docMenuButton.value?.element ?? null);
// 菜单容器引用
const docMenuWrapperRef = ref<HTMLElement | null>(null);
const { style: docMenuStyle } = useAnchoredPosition({
  anchor: docMenuButtonRef,
  floating: docMenuWrapperRef,
  open: showDocMenu,
});
// 文档级工具面板（审阅等）从“更多”按钮右沿向下展开。
const { style: headerToolPanelStyle } = useAnchoredPosition({
  anchor: currentHeaderToolButton,
  floating: headerToolPanelRef,
  open: () => activeHeaderTool.value !== null,
  placement: { align: 'end' },
});

// 当前激活文档对应的 Workspace 节点（用于判断文档类型）
const currentDocumentNode = computed(() => {
  const documentId = fileStore.currentFilePath;
  if (!documentId) return null;
  return treeStore.findNodeById(documentId);
});

// 是否为 Markdown 文档：
// - 导出/加知识库菜单是 platform Markdown 文档能力；
// - 判断来源必须走 document type registry，避免 host 通过排除某个插件类型来猜测。
const isMarkdownDocument = computed(() => {
  const node = currentDocumentNode.value;
  if (node) {
    return getDocumentTypeByNodeType(node.type)?.activeDocumentType === 'editor';
  }

  // 如果节点信息缺失，只根据 layout activeDocument 类型判断，避免回到旧视图双源。
  const activeType = activeDocumentType.value;
  return typeof activeType === 'string' && getDocumentTypeByActiveType(activeType)?.activeDocumentType === 'editor';
});

// 是否有激活的 Markdown 文档（用于控制菜单显示）
const hasActiveDocument = computed(() => !!fileStore.currentFilePath && isMarkdownDocument.value);
const hasStandaloneDocumentMenu = computed(() => {
  return scene.value.kind === 'workspace' && combinedDocMenuOptions.value.length > 0;
});

watch(hasActiveDocument, (canShow) => {
  if (!canShow && activeHeaderTool.value === 'review') {
    activeHeaderTool.value = null;
  }
  if (!canShow) showReadingTypography.value = false;
});

// 文档菜单选项：这些是 platform Markdown 能力。插件文档的操作由
// documentActionMenu contribution 提供，Host 不根据具体插件类型推测。
const docMenuOptions = computed<CustomSelectOption<Exclude<DocMenuValue, null>>[]>(() => {
  if (!hasActiveDocument.value) return [];
  return [
    {
      value: 'export',
      text: layoutMessage('layout.header.documentMenu.export'),
      children: [
        { value: 'export-txt', text: layoutMessage('layout.header.documentMenu.exportTxt') },
        { value: 'export-markdown', text: layoutMessage('layout.header.documentMenu.exportMarkdown') },
        { value: 'export-pdf', text: layoutMessage('layout.header.documentMenu.exportPdf') },
        { value: 'export-docx', text: layoutMessage('layout.header.documentMenu.exportDocx') },
      ],
    },
    { value: 'review-document', text: layoutMessage('layout.header.documentMenu.review') },
    { value: 'reading-typography', text: layoutMessage('layout.header.documentMenu.readingTypography') },
  ];
});

const currentDocumentActionContext = computed(() => {
  const projectId = navigationScope.currentProjectId;
  const documentId = activeDocumentId.value;
  const type = activeDocumentType.value;
  if (!projectId || !documentId || !type) return null;
  return freezeWorkspaceDocumentActionContext({ projectId, documentId, activeDocumentType: type,
    displayName: currentDocumentNode.value?.name ?? layoutMessage('layout.header.untitledDocument') });
});
const frozenDocumentActionContext = ref<DocumentActionMenuContext | null>(null);
const combinedDocMenuOptions = computed<CustomSelectOption<DocumentActionMenuOptionValue>[]>(() => [
  ...(activeDocumentId.value && navigationScope.currentProjectId ? [{ value: 'document-backlinks', text: backlinksMessage('backlinks.title') }] : []),
  ...(historyPreviewComponent.value ? [{ value: 'document-history', text: historyMessage('history.title') }] : []),
  ...docMenuOptions.value,
  ...(currentDocumentActionContext.value && pluginDocumentActionMenu.value?.isAvailable(currentDocumentActionContext.value)
    ? pluginDocumentActionMenu.value.getOptions(currentDocumentActionContext.value) : []),
]);

const handleWindowAction = (action: 'minimize' | 'maximize' | 'close') => {
  const electronApi = window.electronAPI;
  if (electronApi) {
    electronApi.windowAction(action);
  } else {
    console.error('electronAPI not available');
  }
};

// ==================== 文档级“更多”菜单逻辑 ====================

// 切换文档菜单显示状态
const toggleDocMenu = () => {
  // 浮层开着时再点“更多”，换回菜单，两者不同时出现。
  showReadingTypography.value = false;
  if (!showDocMenu.value) frozenDocumentActionContext.value = currentDocumentActionContext.value;
  showDocMenu.value = !showDocMenu.value;
};

type DocMenuValue =
  | 'export'
  | 'review-document'
  | 'reading-typography'
  | 'export-txt'
  | 'export-markdown'
  | 'export-pdf'
  | 'export-docx'
  | null;

// 处理文档菜单选项选择
const handleDocMenuSelect = async (value: unknown) => {
  const context = frozenDocumentActionContext.value;
  showDocMenu.value = false;
  if (value === 'document-backlinks' && activeDocumentId.value && navigationScope.currentProjectId) { showDocumentBacklinks.value = true; return; }
  if (value === 'document-history' && historyPreviewComponent.value && activeDocumentId.value) {
    openDocumentHistory();
    return;
  }
  const menu = pluginDocumentActionMenu.value;
  if (context && (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean')
    && await selectDocumentAction(menu, value, context)) return;

  // 安全兜底：如果当前不是 Markdown 文档，则不执行任何操作
  if (!hasActiveDocument.value) {
    showDocMenu.value = false;
    return;
  }

  // 文档导出相关操作仅对 Markdown 文档开放
  switch (value) {
    case 'review-document':
      activeHeaderTool.value = 'review';
      break;
    case 'reading-typography':
      showReadingTypography.value = true;
      break;
    case 'export-txt':
      uiStore.setExportSettingsVisible(true, 'txt');
      break;
    case 'export-markdown':
      uiStore.setExportSettingsVisible(true, 'markdown');
      break;
    case 'export-pdf':
      uiStore.setExportSettingsVisible(true, 'pdf');
      break;
    case 'export-docx':
      uiStore.setExportSettingsVisible(true, 'docx');
      break;
    default:
      // 预留：未来可在此扩展其他文档级操作（如修订模式、文档属性等）
      break;
  }

  showDocMenu.value = false;
};

</script>
