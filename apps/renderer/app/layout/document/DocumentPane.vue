<template>
  <section ref="paneRoot" class="document-pane" :class="`document-pane--${layoutState.layoutMode}`">
    <div ref="paneBody" class="document-pane__body" :style="bodyStyle">
      <div v-if="showCommandBar" ref="commandBarDock" class="document-pane__command-bar">
        <EditorCommandBar />
      </div>
      <OutlineSidebar v-if="activeDocument?.type === 'editor'" />
      <OutlineToggleButton v-if="activeDocument?.type === 'editor'" />
      <DocumentSurface />
      <!-- 收起后的胶囊在字数左侧：字数始终贴右，不随格式栏收起展开移动。 -->
      <div
        v-if="showFooterEnd"
        ref="footerEnd"
        class="document-pane__footer-end"
      >
        <EditorCommandBarToggle v-if="!editorDocumentSettings.menuBarVisible" />
        <CharacterCount
          v-if="editorDocumentSettings.characterCountVisible"
          class="document-pane__character-count"
          :count="editorDocumentSettings.characterCount"
        />
      </div>
    </div>

    <Transition :name="animateCommentsPanel ? 'document-comments-panel' : undefined" :css="animateCommentsPanel">
      <div
        v-if="showCommentsPanel && commentsController"
        class="document-pane__comments"
        :class="{ 'document-pane__comments--overlay': isCommentsOverlay }"
      >
        <DocumentCommentsPanel
          :key="commentsController.documentId"
          :controller="commentsController"
        />
      </div>
    </Transition>
  </section>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, provide, ref, watch } from 'vue';
import { useLayoutStore } from '@/app/layout/store/layoutStore';
import { documentPaneFollowsSidebarTransition } from '@/app/layout/functions/workspacePaneGeometry';
import { shouldOverlayDocumentCommentsPanel } from '@/app/layout/functions/documentCommentsLayout';
import { observeElementHeight, observeElementWidth } from '@/shared/composables/observeElementHeight';
import { useActiveDocumentComments } from '@/app/layout/composables/useActiveDocumentComments';
import { useEditorDocumentSettingsStore } from '@/domains/editor/features/DocumentSettings';
import EditorCommandBar from '@/domains/editor/ui/EditorCommandBar.vue';
import EditorCommandBarToggle from '@/domains/editor/ui/EditorCommandBarToggle.vue';
import OutlineSidebar from '@/domains/editor/features/outline/OutlineSidebar.vue';
import OutlineToggleButton from '@/domains/editor/features/outline/OutlineToggleButton.vue';
import { useCommandBarDockMorph } from '@/domains/editor/features/command-bar-dock';
import { EDITOR_WIDTH_TRANSITION_ACTIVE_KEY } from '@/domains/editor/features/width-transition-layout';
import {
  COMMENT_AGENT_DIRECTORY_KEY,
  COMMENT_AUTHOR_NAME_KEY,
  useCommentsViewStore,
} from '@/domains/comments';
import { useCommentAuthorName } from '@/app/workflows/actor-names/useCommentAuthorName';
import { useCommentAgentDirectory } from '@/app/workflows/comment-agents/useCommentAgentDirectory';
import { CharacterCount } from '@linnya/renderer-ui';
import DocumentCommentsPanel from './DocumentCommentsPanel.vue';
import DocumentSurface from './DocumentSurface.vue';

const layoutStore = useLayoutStore();
const editorDocumentSettings = useEditorDocumentSettingsStore();
const commentsView = useCommentsViewStore();

const layoutState = computed(() => layoutStore.state);
const activeDocument = computed(() => layoutState.value.activeDocument);
const commentsController = useActiveDocumentComments();
const hasCommentsController = computed(() => commentsController.value !== null);
const showCommentsPanel = computed(
  () => commentsView.listOpen && hasCommentsController.value,
);

// 只有用户开关列表时才播滑入淡出；切到或离开不支持评论的文档时立即收起/恢复，不播动画。
const animateCommentsPanel = ref(false);
watch(
  () => commentsView.listOpen,
  () => {
    animateCommentsPanel.value = true;
  },
  { flush: 'sync' },
);
watch(
  hasCommentsController,
  () => {
    animateCommentsPanel.value = false;
  },
  { flush: 'sync' },
);

// 作者名要读 Agent 注册表，内容旁的评论卡片和右侧评论列表共用这一份。
provide(COMMENT_AUTHOR_NAME_KEY, useCommentAuthorName());
// 能把评论交给谁、用什么模型，同样两处共用。
provide(COMMENT_AGENT_DIRECTORY_KEY, useCommentAgentDirectory());

/** 实测文档窗格自身宽度，用于判断右侧评论列表是并排摆放还是作为浮层盖在正文右侧。 */
const paneRoot = ref<HTMLElement | null>(null);
const paneWidth = ref(0);
const stopPaneWidthObserve = observeElementWidth(paneRoot, paneWidth);
const isCommentsOverlay = computed(() => shouldOverlayDocumentCommentsPanel(paneWidth.value));

/** Markdown 文档的命令条悬浮在正文底部居中，不占一整行；设置里可关闭。 */
const showCommandBar = computed(
  () => activeDocument.value?.type === 'editor' && editorDocumentSettings.menuBarVisible,
);
/** 右下底栏承接收起后的格式胶囊与字数统计；仅在至少展示其中一项时挂载，避免空容器占位。 */
const showFooterEnd = computed(
  () =>
    activeDocument.value?.type === 'editor' &&
    (!editorDocumentSettings.menuBarVisible || editorDocumentSettings.characterCountVisible),
);

/**
 * 窗格底部由居中命令条、右下底栏（收起胶囊/字数）与其它底部浮条（如修订工具条）共用。
 * 居中命令条展开或收起成右下底栏时，都实测当前底部常驻控件的实际高度交给 CSS，
 * 由 DocumentPane.css 算出 `--document-pane-bottom-reserve`：其它底部浮条叠在其上方，
 * 避免在窄栏或双栏下与右下角按钮互相遮挡。量实际高度而不是写死偏移，组件尺寸仍归 renderer-ui。
 */
const commandBarDock = ref<HTMLElement | null>(null);
const footerEnd = ref<HTMLElement | null>(null);
const commandBarHeight = ref(0);
const footerEndHeight = ref(0);

const stopCommandBarObserve = observeElementHeight(commandBarDock, commandBarHeight);
const stopFooterEndObserve = observeElementHeight(footerEnd, footerEndHeight);

onBeforeUnmount(() => {
  stopPaneWidthObserve();
  stopCommandBarObserve();
  stopFooterEndObserve();
  layoutStore.setDocumentPaneBottomDockHeight(0);
});

/** 格式栏收起成右下角胶囊、胶囊展开回格式栏时的变形动画；切换来源不限于按钮（设置页开关同样生效）。 */
const paneBody = ref<HTMLElement | null>(null);
useCommandBarDockMorph({
  container: paneBody,
  bar: () => commandBarDock.value?.querySelector<HTMLElement>('.linnya-command-bar') ?? null,
  pill: () => footerEnd.value?.querySelector<HTMLElement>('.editor-command-bar-toggle') ?? null,
  expanded: () => editorDocumentSettings.menuBarVisible,
});

const bottomDockHeight = computed(() => Math.max(commandBarHeight.value, footerEndHeight.value));
// 全局通知条在文档栏之外，也要知道底栏多高才能叠在它上方。
watch(bottomDockHeight, height => layoutStore.setDocumentPaneBottomDockHeight(height), { immediate: true });

const bodyStyle = computed(() => ({
  '--document-pane-bottom-dock-height': `${bottomDockHeight.value}px`,
}));

/**
 * 侧栏按钮收放的 300ms 里，文档在主栏时正文每帧都按新宽度换行。告诉编辑器宽度正在过渡：
 * 视口附近的块照常逐帧重排，屏幕外的块暂不排版，过渡结束再一次排到最终宽度（见编辑器 width-transition-layout）。
 * 拖拽分割条不在此列，那是逐帧硬夹紧的实时布局。
 */
provide(EDITOR_WIDTH_TRANSITION_ACTIVE_KEY, computed(() => (
  layoutStore.sidebarTransitionActive && documentPaneFollowsSidebarTransition(layoutState.value)
)));
</script>
