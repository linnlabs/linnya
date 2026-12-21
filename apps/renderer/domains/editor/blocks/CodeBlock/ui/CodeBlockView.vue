<!-- src/renderer/features/CodeBlock/ui/CodeBlockView.vue -->

<template>
  <node-view-wrapper
    ref="nodeViewWrapperRef"
    class="code-block-outer"
    :data-node-type="'codeBlockOuter'"
    :data-block-id="node.attrs.id"
    :data-scroll-mode="extension.options.scrollMode"
    :data-word-wrap="isWrapped ? 'true' : undefined"
    :data-collapsed="isCollapsed ? 'true' : undefined"
  >
    <!-- 始终显示的语言名称 -->
    <div class="language-display" contenteditable="false">{{ displayLanguage }}</div>

    <!-- 仅激活+悬停时显示的下拉选择器（离屏时不挂载） -->
    <div v-if="editor.isEditable && blockActivation.isUiActive.value && extension.options.allowLanguageSelection" class="language-selector-container" contenteditable="false" ref="selectorContainerRef">
      <!-- 现在这是唯一的触发器 - 一个纯粹的视觉元素 -->
      <div
        class="language-selector"
        @click.stop.prevent="openCustomMenu"
        :title="editorMessage('editor.codeBlock.language.select')"
        ref="languageSelectorRef"
      >
        <span>{{ displayLanguage }}</span>
        <ChevronIcon direction="down" class="chevron-icon" :class="{ 'is-open': isCustomMenuOpen }" />
      </div>
    </div>

    <!-- 菜单移到 body，避开块的层叠上下文。与工具条菜单同一套：位置和入场方向来自 useAnchoredPosition，
         菜单表面自带入场，外层只补共享退场。 -->
    <Teleport to="body">
      <DropdownTransition leave-only>
        <div
          v-if="isCustomMenuOpen"
          ref="menuLayerRef"
          :style="menuStyle"
        >
          <CustomSelect
            ref="customSelectRef"
            :modelValue="node.attrs.language || 'plaintext'"
            :options="languageOptions"
            :manualMode="true"
            :variant="'minimal'"
            :fontSize="'0.8rem'"
            @update:modelValue="handleLanguageUpdate"
            @close="closeCustomMenu"
            class="custom-language-select"
          />
        </div>
      </DropdownTransition>
    </Teleport>

    <div v-if="blockActivation.isUiActive.value" class="code-block-controls" contenteditable="false">
      <IconButton
        v-if="runnable"
        :label="running ? editorMessage('editor.codeBlock.action.showSource') : editorMessage('editor.codeBlock.action.run')"
        :active="running"
        class="run-button"
        @click="running = !running"
      >
        <CodeIcon v-if="running" />
        <PlayPauseIcon v-else :playing="false" />
      </IconButton>
      <IconButton
        :label="isWrapped ? editorMessage('editor.codeBlock.action.unwrap') : editorMessage('editor.codeBlock.action.wrap')"
        :active="isWrapped"
        class="wrap-button"
        @click="toggleWordWrap"
      >
        <TextWrapIcon />
      </IconButton>
      <IconButton
        :label="isCollapsed ? editorMessage('editor.codeBlock.action.expand') : editorMessage('editor.codeBlock.action.collapse')"
        :active="isCollapsed"
        class="collapse-button"
        @click="toggleCollapse"
      >
        <ChevronIcon :direction="isCollapsed ? 'right' : 'down'" />
      </IconButton>
      <IconButton
        :label="isCopied ? editorMessage('editor.codeBlock.action.copied') : editorMessage('editor.codeBlock.action.copy')"
        class="copy-button"
        @click="copyCode"
      >
        <CopyIcon :copied="isCopied" />
      </IconButton>
    </div>
    <div
      class="code-block editor-block"
      :data-node-type="'codeBlock'"
      :data-type="'code-block'"
      :data-block-id="node.attrs.id"
      :data-block-type="node.attrs.blockType"
      :data-is-empty="isEmpty ? 'true' : 'false'"
    >
      <pre :data-language="node.attrs.language || 'plaintext'" spellcheck="false"><code :class="`language-${node.attrs.language || 'plaintext'}`"><node-view-content /></code></pre>
      <button
        v-if="isCollapsed"
        type="button"
        contenteditable="false"
        class="code-block-collapsed-summary"
        @click.stop.prevent="toggleCollapse"
      >
        {{ editorMessage('editor.codeBlock.collapsedLines', { count: lineCount }) }}
      </button>
      <!-- 结果接在代码下方：代码仍可编辑，改完结果跟着更新。运行状态只属于这次查看，不写进文档。 -->
      <CodePreview v-if="running && runnable" contenteditable="false" class="code-block-preview" :code="previewCode" />
    </div>
  </node-view-wrapper>
</template>

<script setup>
import { NodeViewWrapper, NodeViewContent, nodeViewProps } from '@tiptap/vue-3';
import { computed, ref, watch, onMounted, onBeforeUnmount, inject } from 'vue';
import {
  canRunCodePreview,
  CodePreview,
  CustomSelect,
  DropdownTransition,
  IconButton,
  rendererUiOverlayLayer,
  useAnchoredPosition,
  useCopyFeedback,
  useTimer,
} from '@linnya/renderer-ui';
import { ChevronIcon, CodeIcon, CopyIcon, PlayPauseIcon, TextWrapIcon } from '@linnya/renderer-ui/icons';
import { useCurrentBlockActivation } from '../../../ui/composables/useCurrentBlockActivation';
import {
  dispatchNodeViewRenderVirtualizationKeepAlive,
  RENDER_VIRTUALIZATION_KEEP_ALIVE_PORT_KEY,
} from '../../../features/RenderVirtualization';
import { useEditorLocalization } from '../../../ui/useEditorLocalization';
import { readCodeBlockLanguageOptions } from '../functions/codeBlockPresentation';
// 视觉样式随 NodeView 加载：独立文件编辑器不装配编辑器总样式，不能指望别处已经加载过它。
import '../../../styles/blocks/code/CodeBlockView.css';

const props = defineProps(nodeViewProps);
const renderVirtualizationKeepAlivePort = inject(RENDER_VIRTUALIZATION_KEEP_ALIVE_PORT_KEY, null);
const { editorMessage } = useEditorLocalization();

// 块激活状态：离屏时关闭 hover 控件，降低渲染成本
const blockActivation = useCurrentBlockActivation();

const customSelectRef = ref(null);
const nodeViewWrapperRef = ref(null);
const languageSelectorRef = ref(null);
const selectorContainerRef = ref(null);
const isCustomMenuOpen = ref(false);
const menuLayerRef = ref(null);
// 菜单与语言选择器左对齐、离它 8px；放不下翻到上方，滚动和缩放时跟着走。
const menuAnchored = useAnchoredPosition({
  anchor: selectorContainerRef,
  floating: menuLayerRef,
  open: isCustomMenuOpen,
  placement: { side: 'bottom', align: 'start', gap: 8 },
});
const menuStyle = computed(() => ({ ...menuAnchored.style.value, zIndex: rendererUiOverlayLayer('portalMenu') }));
const { feedback: isCopied, show: showCopied } = useCopyFeedback(false);
const isWrapped = ref(false);
const isCollapsed = ref(false);
const running = ref(false);
const runnable = computed(() => canRunCodePreview(props.node.attrs.language));
const previewCode = ref(props.node.textContent);
// 每次按键都重跑会让页面不停闪，等停手再更新。
const previewTimer = useTimer();
watch(() => props.node.textContent, code => {
  previewTimer.start(() => { previewCode.value = code; }, 500);
});

// 定义语言选项数组，供 CustomSelect 使用
const languageOptions = computed(() => readCodeBlockLanguageOptions(editorMessage));

// 是否为空
const isEmpty = computed(() => {
  return props.node.textContent.length === 0;
});

const lineCount = computed(() => {
  const text = props.node.textContent;
  return text ? text.split('\n').length : 1;
});

const toggleWordWrap = () => {
  isWrapped.value = !isWrapped.value;
};

const toggleCollapse = () => {
  isCollapsed.value = !isCollapsed.value;
};

// 打开/切换自定义菜单
const openCustomMenu = (event) => {
  // 如果菜单已经打开，则关闭它
  if (isCustomMenuOpen.value) {
    closeCustomMenu();
    return;
  }

  // --- 以下是菜单未打开时的打开逻辑 ---

  // 阻止事件冒泡，确保不会触发其他事件
  event.stopPropagation();
  event.preventDefault();

  // 打开菜单
  isCustomMenuOpen.value = true;
};

// 关闭自定义菜单
const closeCustomMenu = () => {
  isCustomMenuOpen.value = false;
};

const setVirtualizationKeepAlive = (active) => {
  dispatchNodeViewRenderVirtualizationKeepAlive({
    target: nodeViewWrapperRef.value?.$el ?? null,
    editor: props.editor,
    getPos: props.getPos,
    reason: 'interaction-open',
    active,
    keepAlivePort: renderVirtualizationKeepAlivePort,
  });
};

// 添加全局ESC键关闭
const handleKeyDown = (e) => {
  if (e.key === 'Escape' && isCustomMenuOpen.value) {
    closeCustomMenu();
  }
};

// 组件挂载时添加键盘事件监听
onMounted(() => {
  document.addEventListener('keydown', handleKeyDown);
});

// 组件卸载时移除键盘事件监听
onBeforeUnmount(() => {
  setVirtualizationKeepAlive(false);
  document.removeEventListener('keydown', handleKeyDown);
});

watch(isCustomMenuOpen, (open) => {
  setVirtualizationKeepAlive(open);
});

// 处理语言更新
const handleLanguageUpdate = (newLangValue) => {
  // Tiptap 属性中，null 代表 plaintext
  const language = newLangValue === 'plaintext' ? null : newLangValue;
  props.updateAttributes({ language });
  // 选择后自动关闭菜单
  closeCustomMenu();
};

// 复制代码（仅图标变化为对勾，不改变按钮尺寸或追加文字）
const copyCode = () => {
  const code = props.node.textContent;
  if (!code) return;
  navigator.clipboard.writeText(code)
    .then(() => {
      showCopied(true);
    })
    .catch(err => {
      console.error('复制失败:', err);
    });
};

// 计算属性，用于显示更友好的语言名称
const displayLanguage = computed(() => {
  const lang = props.node.attrs.language;
  const found = languageOptions.value.find(opt => opt.value === (lang || 'plaintext'));
  return found ? found.text : (lang || editorMessage('editor.codeBlock.language.plainText'));
});
</script>
