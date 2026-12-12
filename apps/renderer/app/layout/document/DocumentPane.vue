<template>
  <section class="document-pane" :class="`document-pane--${layoutState.layoutMode}`">
    <div ref="paneBody" class="document-pane__body" :style="bodyStyle">
      <div v-if="showCommandBar" ref="commandBarDock" class="document-pane__command-bar">
        <EditorCommandBar />
      </div>
      <OutlineSidebar v-if="activeDocument?.type === 'editor'" />
      <OutlineToggleButton v-if="activeDocument?.type === 'editor'" />
      <DocumentSurface />
      <!-- 收起后的胶囊在字数左侧：字数始终贴右，不随格式栏收起展开移动。 -->
      <div
        v-if="activeDocument?.type === 'editor'"
        ref="footerEnd"
        class="document-pane__footer-end"
      >
        <EditorCommandBarToggle v-if="!editorDocumentSettings.menuBarVisible" />
        <CharacterCount
          v-if="editorDocumentSettings.characterCountVisible"
          class="document-pane__character-count"
          :count="editorDocumentSettings.characterCount"
          @width-change="editorDocumentSettings.setCharacterCountActualWidth"
        />
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, provide, ref, watch } from 'vue';
import { useLayoutStore } from '@/app/layout/store/layoutStore';
import { documentPaneFollowsSidebarTransition } from '@/app/layout/functions/workspacePaneGeometry';
import { useEditorDocumentSettingsStore } from '@/domains/editor/features/DocumentSettings';
import EditorCommandBar from '@/domains/editor/ui/EditorCommandBar.vue';
import EditorCommandBarToggle from '@/domains/editor/ui/EditorCommandBarToggle.vue';
import OutlineSidebar from '@/domains/editor/features/outline/OutlineSidebar.vue';
import OutlineToggleButton from '@/domains/editor/features/outline/OutlineToggleButton.vue';
import { useCommandBarDockMorph } from '@/domains/editor/features/command-bar-dock';
import { EDITOR_WIDTH_TRANSITION_ACTIVE_KEY } from '@/domains/editor/features/width-transition-layout';
import { CharacterCount } from '@linnya/renderer-ui';
import DocumentSurface from './DocumentSurface.vue';

const layoutStore = useLayoutStore();
const editorDocumentSettings = useEditorDocumentSettingsStore();

const layoutState = computed(() => layoutStore.state);
const activeDocument = computed(() => layoutState.value.activeDocument);
/** Markdown 文档的命令条悬浮在正文底部居中，不占一整行；设置里可关闭。 */
const showCommandBar = computed(
  () => activeDocument.value?.type === 'editor' && editorDocumentSettings.menuBarVisible,
);

/**
 * 窗格底部是命令条与其它底部浮条（如修订工具条）共用的区域。命令条显示时把它的实际高度交给 CSS，
 * 由 DocumentPane.css 算出 `--document-pane-bottom-reserve`：其它底部浮条至少离底这么多，叠在命令条上方。
 * 量实际高度而不是写死数字，命令条的按钮尺寸来自 renderer-ui，这里不复制。
 */
const commandBarDock = ref<HTMLElement | null>(null);
const commandBarHeight = ref(0);
let commandBarObserver: ResizeObserver | null = null;

watch(commandBarDock, (element) => {
  commandBarObserver?.disconnect();
  commandBarObserver = null;
  commandBarHeight.value = 0;
  if (!element) return;
  commandBarObserver = new ResizeObserver(() => {
    commandBarHeight.value = element.offsetHeight;
  });
  commandBarObserver.observe(element);
});

onBeforeUnmount(() => commandBarObserver?.disconnect());

/** 格式栏收起成右下角胶囊、胶囊展开回格式栏时的变形动画；切换来源不限于按钮（设置页开关同样生效）。 */
const paneBody = ref<HTMLElement | null>(null);
const footerEnd = ref<HTMLElement | null>(null);
useCommandBarDockMorph({
  container: paneBody,
  bar: () => commandBarDock.value?.querySelector<HTMLElement>('.linnya-command-bar') ?? null,
  pill: () => footerEnd.value?.querySelector<HTMLElement>('.editor-command-bar-toggle') ?? null,
  expanded: () => editorDocumentSettings.menuBarVisible,
});

const bodyStyle = computed(() => ({
  '--document-pane-command-bar-height': `${commandBarHeight.value}px`,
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
