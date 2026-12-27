<!--
  应用主布局组件
  
  职责：
  - 组装应用的整体布局结构
  - 协调各布局区域（头部、侧边栏、内容区域）
  - 通过 slot 渲染页面内容
  
  拆分说明：
  - 全局快捷键：useGlobalKeyboardShortcuts
  - 主题管理：useThemeManager
  - 侧边栏动画事件：useSidebarAnimationEvents
  - 内容区左边距：useContentAreaStyle
  - 全局模态框：GlobalModals.vue
  - 全局样式：styles/index.css
-->
<template>
  <div
    class="app-layout"
    :class="{
      'block-hover-enabled': editorDocumentSettings.blockHoverEnabled,
      'app-layout--sidebar-animating': isSidebarAnimating,
      'app-layout--sidebar-collapsed': !uiStore.sidebarVisible,
      'app-layout--workspace-stage': isWorkspaceStageActive,
    }"
  >
    <!-- 头部导航栏 -->
    <AppHeader />

    <!-- 左侧边栏：显隐由上面的 app-layout--sidebar-collapsed 驱动，不用 <transition>（它要隔两帧才换到终态类，
         侧栏会比正文晚起步）。位置贴在 .content-area 左缘上随正文走，见 layout-transitions.css。 -->
    <Sidebar />
    
    <!-- 主体容器 -->
    <div class="main-container">
      <!-- 内容区域 -->
      <div 
        class="content-area" 
        :style="contentAreaStyle" 
        @transitionend="emitSidebarTransitionEnd"
        @transitioncancel="emitSidebarTransitionEnd"
      >
        <!-- 后台服务停止、重启或卡住时的全局说明 -->
        <BackendHealthStrip />

        <!-- 主内容区域 -->
        <div
          class="app-scene-shell"
          :class="{
            [documentShellClass]: !!documentShellClass,
            'for-non-editor': shellDocumentType !== 'editor',
            // 知识库和插件商店由场景容器滚动，滚动条才能贴主内容区右侧。
            'for-knowledge-base': isKnowledgeBaseScene,
            'for-plugin-store': isPluginStoreScene,
            // 项目概览：整页一览表，表头固定、表体自己滚动
            'for-project-overview': isProjectOverviewScene,
            // 定时任务：列表页与详情页各自整页滚动
            'for-scheduled-tasks': isScheduledTasksScene,
            // 工作台：整页滚动
            'for-workbench': isWorkbenchScene,
            // Agent 管理：列表页与编辑页各自整页滚动
            'for-custom-agents': isCustomAgentsScene,
            // 对话居中工作台：全屏无留白，由对话主导页内部管理布局
            'for-chat-centric': isWorkspaceScene && !isWorkspaceDocumentActive,
            'for-workspace-stage': isWorkspaceStageActive,
          }"
        >
          <div class="scroll-content-wrapper">
            <slot></slot>
          </div>
        </div>
      </div>
    </div>
    
    <!-- 全局模态框 -->
    <GlobalModals />

    <!-- 全局 LaTeX 输入面板（打开 Markdown 编辑器后再挂载，避免首屏提前拉入编辑器与 KaTeX chunk） -->
    <LatexInputPanel v-if="hasOpenedEditorDocument" />
    
    <!-- 通知栏 -->
    <GlobalNotificationBar
      :reserved-trailing-width="notificationPlacement.trailingWidth"
      :bottom="notificationPlacement.bottom"
    />
    
    <!-- 块操作菜单 -->
    <BlockActionMenu v-if="hasOpenedEditorDocument" />
    <!-- 块菜单“查看 Markdown 原文” -->
    <MarkdownSourceDialog v-if="hasOpenedEditorDocument" />
    <!-- 块菜单“抽成新笔记” -->
    <NoteExtractionDialog v-if="hasOpenedEditorDocument" :project-name="activeProjectName" />
  </div>
</template>

<script setup lang="ts">
import { computed, defineAsyncComponent, onMounted, ref, watch } from 'vue';
import { useUIStore } from '@/shared/stores/ui';
import { useLayoutStore } from './store/layoutStore';
import { useEditorDocumentSettingsStore } from '@/domains/editor/features/DocumentSettings';
import { useWorkspacePaneGeometry } from './composables/useWorkspacePaneGeometry';
import { resolveNotificationPlacement } from './functions/notificationPlacement';

// 布局组件
import AppHeader from './AppHeader/index.vue';
import Sidebar from './sidebar/Sidebar.vue';
import GlobalModals from './GlobalModals.vue';

// 编辑器全局弹层与菜单在首次打开 Markdown 文档后再按需加载，避免首屏提前拉入编辑器与 KaTeX chunk。
const LatexInputPanel = defineAsyncComponent(() => import('@/domains/editor/blocks/LatexBlock/ui/LatexInputPanel.vue'));
const BlockActionMenu = defineAsyncComponent(() => import('@/domains/editor/features/blockActionMenu/ui/BlockActionMenu.vue'));
const MarkdownSourceDialog = defineAsyncComponent(() => import('@/domains/editor/features/external-markdown/ui/MarkdownSourceDialog.vue'));
const NoteExtractionDialog = defineAsyncComponent(() => import('@/domains/editor/features/note-extraction/ui/NoteExtractionDialog.vue'));

// 共享组件
import { GlobalNotificationBar } from '@/app/notification';
import { BackendHealthStrip } from '@/app/backend-health';

// Composables
import { 
  useGlobalKeyboardShortcuts, 
  useThemeManager, 
  useFontSmoothingManager,
  useSidebarAnimationEvents,
  useContentAreaStyle,
  useStartupNavigationScope,
  useSidebarSelectionVisibility,
} from './composables';
import { getDocumentTypeByActiveType } from '@/app/plugins/registry';
import { useWorkspaceProjectsStore } from '@/domains/workspace/store/WorkspaceProjectsStore';
import { installDocumentTabsSync } from './orchestration/documentTabs';

// Store
const uiStore = useUIStore();
// 持久化数据会绕过 action 直接恢复，布局挂载前先收敛到当前侧栏契约。
uiStore.normalizeSidebarWidth();
const editorDocumentSettings = useEditorDocumentSettingsStore();
const layoutStore = useLayoutStore();
const workspaceProjects = useWorkspaceProjectsStore();
const activeProjectName = computed(() => workspaceProjects.activeProject?.name ?? null);
const scene = computed(() => layoutStore.state.scene);
const isWorkspaceScene = computed(() => scene.value.kind === 'workspace');
const isKnowledgeBaseScene = computed(() => scene.value.kind === 'knowledge-base');
const isPluginStoreScene = computed(() => scene.value.kind === 'plugin-store');
const isProjectOverviewScene = computed(() => scene.value.kind === 'project-overview');
const isScheduledTasksScene = computed(() => scene.value.kind === 'scheduled-tasks');
const isWorkbenchScene = computed(() => scene.value.kind === 'workbench');
const isCustomAgentsScene = computed(() => scene.value.kind === 'custom-agents');
const isWorkspaceStageActive = computed(() => isWorkspaceScene.value);
const activeDocumentType = computed(() => layoutStore.state.activeDocument?.type ?? null);
const isWorkspaceDocumentActive = computed(() => {
  return isWorkspaceScene.value && layoutStore.state.activeDocument !== null;
});
const shellDocumentType = computed(() => (
  isWorkspaceDocumentActive.value ? activeDocumentType.value : null
));
const documentShellClass = computed(() => {
  const documentType = shellDocumentType.value;
  if (!documentType) return '';
  return getDocumentTypeByActiveType(documentType)?.shellClass ?? '';
});
const hasOpenedEditorDocument = ref(false);
watch(
  () => shellDocumentType.value === 'editor',
  (active) => {
    if (active) hasOpenedEditorDocument.value = true;
  },
  { immediate: true },
);
const { geometry: workspacePaneGeometry } = useWorkspacePaneGeometry();
const notificationPlacement = computed(() => resolveNotificationPlacement({
  isWorkspaceScene: isWorkspaceScene.value,
  layoutMode: layoutStore.state.layoutMode,
  rightPaneOccupiedWidth: workspacePaneGeometry.value.rightPaneOccupiedWidth,
  documentBottomDockHeight: layoutStore.documentPaneBottomDockHeight,
  conversationComposerHeight: layoutStore.conversationComposerHeight,
}));

// 初始化 composables
useGlobalKeyboardShortcuts();
installDocumentTabsSync();
useThemeManager();
useFontSmoothingManager();
useStartupNavigationScope();
useSidebarSelectionVisibility();
const { isSidebarAnimating, emitSidebarTransitionEnd } = useSidebarAnimationEvents();
const { contentAreaStyle } = useContentAreaStyle();

// 启动时初始化逻辑
onMounted(() => {
  console.log('[ANIMATION_DEBUG] AppLayout MOUNTED');

  // 首次安装检测：确保左侧侧边栏默认打开
  // 因为 sidebarVisible 被持久化，pinia persist 恢复后可能不是默认值；
  // 此处通过独立标记判断"首次安装"，强制打开侧边栏以提供良好的初始体验。
  const FIRST_LAUNCH_KEY = 'linnya-first-launch-done';
  if (!localStorage.getItem(FIRST_LAUNCH_KEY)) {
    console.log('[AppLayout] 首次安装检测：默认打开左侧侧边栏');
    uiStore.setSidebarVisible(true);
    localStorage.setItem(FIRST_LAUNCH_KEY, '1');
  }

});
</script>
