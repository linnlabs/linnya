<template>
  <div
    ref="sidebarContentHostRef"
    class="sidebar-content"
    data-overlay-scroll-theme="linnya"
    data-overlay-scroll-visibility="strict-hover"
  >
    <div
      ref="sidebarContentViewportMountRef"
      class="sidebar-content-viewport"
      data-sidebar-scroll-viewport="true"
      @scroll.passive="handleViewportScroll"
      @dragover.prevent="$emit('root-drag-over', $event)"
      @dragleave="$emit('root-drag-leave', $event)"
      @drop.prevent="$emit('root-drop', $event)"
    >
      <!-- 中文说明：多项目场景下项目列表保持挂载、用 v-show 切换，避免从项目返回主列表时整棵重挂载数百个分组节点。 -->
      <SidebarChatList
        v-if="currentScope.kind === 'linnya-assistant' && showAssistantHistory"
        v-show="sidebarNav === 'list'"
        :active="sidebarNav === 'list'"
        :scope="{ kind: 'linnya-assistant' }"
        surface="outer-list"
        :reveal-pulse-key="getConversationRevealPulseKey({ kind: 'linnya-assistant' })"
        :selection-enabled="isWorkspaceScene"
        @display-change="$emit('display-change')"
      />

      <SidebarProjectList
        v-show="sidebarNav === 'list'"
        :projects="projects"
        :scroll-top="listScrollTop"
        :viewport-height="viewportHeight"
        :is-workspace-scene="isWorkspaceScene"
        :is-project-expanded="isProjectExpanded"
        :workspace-message="workspaceMessage"
        @create-project="$emit('create-project')"
        @display-change="$emit('display-change')"
        @project-chat-click="$emit('project-chat-click', $event)"
        @open-project="$emit('open-project', $event)"
        @open-project-overview="$emit('open-project-overview', $event)"
        @edit-project="$emit('edit-project', $event)"
        @open-project-inbox-settings="$emit('open-project-inbox-settings', $event)"
        @delete-project="$emit('delete-project', $event)"
        @project-conversation-prefetch="$emit('project-conversation-prefetch', $event)"
        @project-conversation-selected="$emit('project-conversation-selected', $event)"
        @collapse-transition-start="$emit('collapse-transition-start')"
        @collapse-transition-end="$emit('collapse-transition-end')"
      />

      <!-- 中文说明：项目态在「文件 / 对话」以及返回主列表之间保留面板挂载，避免重挂载与对话列表重拉造成卡顿或闪烁。 -->
      <div
        v-if="hasRenderedProjectView && currentScope.kind === 'project'"
        v-show="sidebarNav !== 'list' && sidebarMode === 'chat'"
        class="project-chat-panel"
      >
        <div class="project-section-heading">
          <div class="section-header">
            <span class="section-title">{{ workspaceMessage('workspace.sidebar.section.recentChats') }}</span>
          </div>
        </div>

        <SidebarChatList
          :scope="{ kind: 'project', projectId: currentScope.projectId }"
          surface="project-panel"
          :active="sidebarNav === 'project' && sidebarMode === 'chat'"
          :search-query="projectChatSearchQuery"
          :reveal-pulse-key="getConversationRevealPulseKey({ kind: 'project', projectId: currentScope.projectId })"
          display-mode="full"
          :selection-enabled="isWorkspaceScene"
          @selected="$emit('project-conversation-selected', currentScope.projectId)"
          @display-change="$emit('display-change')"
        />
      </div>

      <div
        v-if="hasRenderedProjectView && isProjectFilesPanelVisible"
        v-show="sidebarNav !== 'list' && sidebarMode === 'files'"
        class="project-files-panel"
      >
        <div class="project-section-heading">
          <div class="section-header">
            <span class="section-title">{{ workspaceMessage('workspace.sidebar.section.projectFiles') }}</span>
          </div>
        </div>

        <SkeletonRows
          v-if="shouldShowProjectTreeLoading"
          class="workspace-sidebar-skeleton"
          :label="workspaceMessage('workspace.sidebar.fileTree.loading')"
          :rows="6"
          icon
        />

        <FileTreeView
          v-else
          :project-tree="filteredProjectTree"
          :current-project-name="currentProjectName"
          :show-project-title="false"
          :is-filtering="isFilteringProjectFiles"
          :is-drag-over-root="isDragOverRoot"
          @item-click="$emit('tree-item-click', $event)"
          @create-file="$emit('create-file', $event)"
          @create-folder="$emit('create-folder')"
          @show-context-menu="$emit('show-context-menu', $event)"
          @edit-project-info="$emit('edit-active-project')"
          @ai-init-project="$emit('ai-init-project')"
        />
      </div>

      <div v-if="sidebarNav !== 'list' && currentScope.kind !== 'project'" class="sidebar-empty-state">
        {{ workspaceMessage('workspace.sidebar.projectUnavailable') }}
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { onNextFrame, SkeletonRows } from '@linnya/renderer-ui';
import { onBeforeUnmount, onMounted, ref, watch } from 'vue';
import SidebarChatList from '@/domains/conversation/ui/SidebarChatList.vue';
import SidebarProjectList from '@/app/layout/sidebar/components/SidebarProjectList.vue';
import { FileTreeView } from '@/domains/workspace/ui/sidebar';
import type { Project, WorkspaceNode } from '@/domains/workspace/store';
import type { WorkspaceMessageResolver } from '@/domains/workspace/definitions/workspaceMessages';

type WorkspaceSidebarNav = 'list' | 'project';
type WorkspaceSidebarMode = 'chat' | 'files';
type NavigationScope =
  | { kind: 'linnya-assistant' }
  | { kind: 'project'; projectId: string };

const props = defineProps<{
  sidebarNav: WorkspaceSidebarNav;
  sidebarMode: WorkspaceSidebarMode;
  currentScope: NavigationScope;
  showAssistantHistory: boolean;
  projects: Project[];
  isWorkspaceScene: boolean;
  projectChatSearchQuery: string;
  projectTree: WorkspaceNode[];
  filteredProjectTree: WorkspaceNode[];
  currentProjectName: string;
  isFilteringProjectFiles: boolean;
  isDragOverRoot: boolean;
  shouldShowProjectTreeLoading: boolean;
  isProjectFilesPanelVisible: boolean;
  isProjectExpanded: (projectId: string) => boolean;
  getConversationRevealPulseKey: (scope: NavigationScope) => number;
  workspaceMessage: WorkspaceMessageResolver;
}>();

defineEmits<{
  'create-project': [];
  'root-drag-over': [event: DragEvent];
  'root-drag-leave': [event: DragEvent];
  'root-drop': [event: DragEvent];
  'display-change': [];
  'project-chat-click': [projectId: string];
  'open-project': [projectId: string];
  'open-project-overview': [projectId: string];
  'edit-project': [project: Project];
  'open-project-inbox-settings': [projectId: string];
  'delete-project': [projectId: string];
  'project-conversation-prefetch': [projectId: string];
  'project-conversation-selected': [projectId: string];
  'collapse-transition-start': [];
  'collapse-transition-end': [];
  'tree-item-click': [payload: { node: WorkspaceNode; event: MouseEvent | KeyboardEvent }];
  'create-file': [payload?: { type?: string }];
  'create-folder': [];
  'show-context-menu': [payload: { event: MouseEvent; item: WorkspaceNode }];
  'edit-active-project': [];
  'ai-init-project': [];
}>();

const sidebarContentHostRef = ref<HTMLElement | null>(null);
const sidebarContentViewportMountRef = ref<HTMLElement | null>(null);
const sidebarContentViewportRef = ref<HTMLElement | null>(null);
const hasRenderedProjectView = ref(props.sidebarNav !== 'list');
const listScrollTop = ref(0);
const viewportHeight = ref(720);
let isSwitchingNav = false;
let viewportResizeObserver: ResizeObserver | null = null;

function syncViewportHeight(): void {
  const height = sidebarContentViewportMountRef.value?.clientHeight ?? 0;
  if (height > 0) {
    viewportHeight.value = height;
  }
}

function handleViewportScroll(event: Event): void {
  if (props.sidebarNav !== 'list' || isSwitchingNav) return;
  const target = event.currentTarget;
  if (target instanceof HTMLElement) {
    listScrollTop.value = target.scrollTop;
  }
}

onMounted(() => {
  syncViewportHeight();
  if (sidebarContentViewportMountRef.value && typeof ResizeObserver !== 'undefined') {
    viewportResizeObserver = new ResizeObserver(syncViewportHeight);
    viewportResizeObserver.observe(sidebarContentViewportMountRef.value);
  }
});

onBeforeUnmount(() => {
  viewportResizeObserver?.disconnect();
});

watch(
  () => props.sidebarNav,
  (nextNav, previousNav) => {
    isSwitchingNav = true;
    if (previousNav === 'list' && nextNav !== 'list') {
      const viewport = sidebarContentViewportMountRef.value;
      if (viewport) {
        listScrollTop.value = viewport.scrollTop;
      }
    }
    if (nextNav !== 'list') {
      hasRenderedProjectView.value = true;
    }
  },
  { flush: 'sync' },
);

watch(
  () => props.sidebarNav,
  (nextNav, previousNav) => {
    const viewport = sidebarContentViewportMountRef.value;
    if (!viewport) {
      isSwitchingNav = false;
      return;
    }
    if (previousNav === 'list' && nextNav !== 'list') {
      viewport.scrollTop = 0;
      isSwitchingNav = false;
      return;
    }
    if (previousNav !== 'list' && nextNav === 'list') {
      const savedScrollTop = listScrollTop.value;
      viewport.scrollTop = savedScrollTop;
      // OverlayScrollbars 在无溢出项目页会将 viewport 设为 overflow:hidden，待下一帧刷新解锁滚动轴后再对齐一次。
      onNextFrame(() => {
        if (props.sidebarNav === 'list' && sidebarContentViewportMountRef.value) {
          sidebarContentViewportMountRef.value.scrollTop = savedScrollTop;
        }
        isSwitchingNav = false;
      });
      return;
    }
    isSwitchingNav = false;
  },
  { flush: 'post' },
);

defineExpose({
  sidebarContentHostRef,
  sidebarContentViewportMountRef,
  sidebarContentViewportRef,
});
</script>
