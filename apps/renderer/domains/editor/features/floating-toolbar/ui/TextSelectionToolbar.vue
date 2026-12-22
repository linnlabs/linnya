<template>
  <ToolbarGroup class="text-selection-toolbar">
    <!-- 子组的分隔线由共享组件生成，避免 Editor 与插件维护两套间距。 -->
    <ToolbarGroup>
      <button
        class="ai-quote-button"
        @click="handleAiQuote"
      >
        <LinnyaIcon class="ai-icon" />
        <span>{{ editorMessage('editor.floatingToolbar.aiReference') }}</span>
      </button>
      <button
        class="ai-quote-button"
        @click="annotateSelection"
      >
        <CommentAddIcon class="ai-icon" />
        <span>{{ editorMessage('editor.floatingToolbar.annotate') }}</span>
      </button>
    </ToolbarGroup>

    <!-- 文本格式化按钮组；下拉都用共享的 ToolbarMenuButton，位置、动效、箭头与其他工具条一致。 -->
    <div class="format-buttons">
      <ToolbarMenuButton
        :label="currentHeadingText"
        :options="headingOptions"
        :model-value="currentHeadingMenuValue"
        :active="isAnyHeadingActive"
        show-selected-checkmark
        @select="selectHeadingLevel"
      >
        <span
          v-if="currentHeadingLevel"
          class="heading-level"
        >H{{ currentHeadingLevel }}</span>
        <HeadingIcon
          v-else
          class="format-icon"
        />
      </ToolbarMenuButton>

      <!-- 加粗按钮 -->
      <ToolbarButton

        :active="isBoldActive"
        :label="editorMessage('editor.floatingToolbar.bold')"
        @click="toggleBold"
      >
        <BoldIcon class="format-icon" />
      </ToolbarButton>

      <!-- 斜体按钮 -->
      <ToolbarButton

        :active="isItalicActive"
        :label="editorMessage('editor.floatingToolbar.italic')"
        @click="toggleItalic"
      >
        <ItalicIcon class="format-icon" />
      </ToolbarButton>

      <!-- 删除线按钮 -->
      <ToolbarButton

        :active="isStrikethroughActive"
        :label="editorMessage('editor.floatingToolbar.strikethrough')"
        @click="toggleStrikethrough"
      >
        <StrikethroughIcon class="format-icon" />
      </ToolbarButton>

      <!-- 行内代码按钮 -->
      <ToolbarButton
        :active="isCodeActive"
        :label="editorMessage('editor.floatingToolbar.inlineCode')"
        @click="toggleInlineCode"
      >
        <CodeIcon class="format-icon" />
      </ToolbarButton>

      <!-- 链接：图标本身就是动作入口，不画下拉箭头；打开时记下选区，输入框抢走焦点后仍知道给哪段文字加链接。 -->
      <ToolbarMenuButton
        :label="editorMessage('editor.floatingToolbar.link')"
        :active="isLinkActive"
        :arrow="false"
        @open="prepareLinkPanel"
      >
        <LinkIcon class="format-icon" />
        <template #panel="{ close }">
          <form
            class="text-selection-link-form"
            @submit.prevent="applyLink(close)"
          >
            <CustomTextInput
              v-model="linkDraft"
              type="url"
              size="compact"
              clearable
              autofocus
              :placeholder="editorMessage('editor.floatingToolbar.linkPlaceholder')"
              @keydown.enter="applyLinkOnEnter($event, close)"
            />
            <BaseButton
              type="button"
              variant="tint"
              size="sm"
              @click="applyLink(close)"
            >
              {{ editorMessage('editor.floatingToolbar.linkApply') }}
            </BaseButton>
            <IconButton
              v-if="isLinkActive"
              size="sm"
              variant="ghost"
              tone="danger"
              :label="editorMessage('editor.floatingToolbar.linkRemove')"
              @click="removeLink(close)"
            >
              <DeleteIcon />
            </IconButton>
          </form>
        </template>
      </ToolbarMenuButton>

      <ToolbarMenuButton
        :label="editorMessage('editor.floatingToolbar.textColor')"
        @open="syncCurrentTextColor"
      >
        <ToolbarColorSymbol
          kind="text"
          :color="currentTextColorCssValue"
        />
        <template #panel="{ close }">
          <InlineTextColorPicker
            class="text-selection-color-panel"
            :model-value="currentTextColor"
            :has-color="selectionHasTextColor"
            :title="editorMessage('editor.floatingToolbar.textColor')"
            :clear-label="editorMessage('editor.floatingToolbar.clearColor')"
            :text-colors="textColors"
            @update:model-value="handleInlineColorChange"
            @select="commitInlineColor($event, close)"
            @clear="clearInlineColor(close)"
          />
        </template>
      </ToolbarMenuButton>
      <ToolbarMenuButton
        :label="editorMessage('editor.floatingToolbar.textHighlight')"
        @open="syncCurrentTextHighlight"
      >
        <ToolbarColorSymbol
          kind="background"
          :color="currentHighlightCssValue"
        />
        <template #panel="{ close }">
          <InlineTextHighlightPicker
            class="text-selection-color-panel"
            :model-value="currentTextHighlight"
            :has-highlight="selectionHasTextHighlight"
            :title="editorMessage('editor.floatingToolbar.textHighlight')"
            :clear-label="editorMessage('editor.floatingToolbar.clearHighlight')"
            :highlight-colors="highlightColors"
            @update:model-value="handleInlineHighlightChange"
            @select="commitInlineHighlight($event, close)"
            @clear="clearInlineHighlight(close)"
          />
        </template>
      </ToolbarMenuButton>

      <!-- 溢出更多格式菜单：行内公式 + 清除格式；浮条最右一个，菜单右对齐。 -->
      <ToolbarMenuButton
        :label="editorMessage('editor.floatingToolbar.more')"
        :options="moreFormatOptions"
        :arrow="false"
        align="end"
        @select="handleMoreFormatSelect"
      >
        <MoreIcon
          class="format-icon"
          direction="horizontal"
        />
      </ToolbarMenuButton>
    </div>
  </ToolbarGroup>
</template>

<script setup>
import {
  BaseButton,
  CustomTextInput,
  IconButton,
  ToolbarButton,
  ToolbarColorSymbol,
  ToolbarGroup,
  ToolbarMenuButton,
} from '@linnya/renderer-ui';
import { computed, ref, watch, onBeforeUnmount } from 'vue';
import {
  BoldIcon,
  CodeIcon,
  CommentAddIcon,
  DeleteIcon,
  HeadingIcon,
  ItalicIcon,
  LinkIcon,
  LinnyaIcon,
  MoreIcon,
  SigmaIcon,
  StrikethroughIcon,
  TextClearFormattingIcon,
} from '@linnya/renderer-ui/icons';
import InlineTextColorPicker from './InlineTextColorPicker.vue';
import InlineTextHighlightPicker from './InlineTextHighlightPicker.vue';
import { addComposerReference } from '@plugin/renderer/composerCommandPort';
import { useNotificationStore } from '@/app/notification';
import { resolveAnnotationTarget } from '../../Annotation/runtime';
import { applyHeadingLevel } from '../../../orchestration/applyHeadingLevel';
import { generateBlockId } from '../../../../../shared/utils/idUtils';
import { useEditorLocalization } from '../../../ui/useEditorLocalization';
import {
  parseFloatingToolbarHeadingOption,
  readFloatingToolbarHeadingOptions,
  readFloatingToolbarHighlightColors,
  readFloatingToolbarTextColors,
  toFloatingToolbarHeadingMenuValue,
} from '../functions/floatingToolbarPresentation';

const props = defineProps({
  editor: {
    type: Object,
    default: null,
  },
});

const editor = computed(() => props.editor);
const notificationStore = useNotificationStore();
const { editorMessage } = useEditorLocalization();

const currentTextColor = ref(null);
// 当前选区是否包含任意文字颜色标记，用于控制「清除颜色」按钮可用状态
const selectionHasTextColor = ref(false);

const currentTextHighlight = ref(null);
// 当前选区是否包含任意文字高亮标记，用于控制「清除高亮」按钮可用状态
const selectionHasTextHighlight = ref(false);

const linkDraft = ref('');
let savedLinkSelection = null;

const moreFormatOptions = computed(() => [
  { value: 'inlineMath', text: editorMessage('editor.floatingToolbar.inlineMath'), iconComponent: SigmaIcon },
  { value: 'clearFormat', text: editorMessage('editor.floatingToolbar.clearFormat'), iconComponent: TextClearFormattingIcon },
]);

const headingOptions = computed(() => readFloatingToolbarHeadingOptions(editorMessage));

const textColors = computed(() => readFloatingToolbarTextColors(editorMessage));
const highlightColors = computed(() => readFloatingToolbarHighlightColors(editorMessage));

let detachSelectionUpdateListener = null;

// 检查加粗是否激活
const isBoldActive = computed(() => {
  return editor.value?.isActive('bold') ?? false;
});

// 检查斜体是否激活
const isItalicActive = computed(() => {
  return editor.value?.isActive('italic') ?? false;
});

// 检查删除线是否激活
const isStrikethroughActive = computed(() => {
  return editor.value?.isActive('strike') ?? false;
});

// 检查行内代码是否激活
const isCodeActive = computed(() => {
  return editor.value?.isActive('code') ?? false;
});

// 检查链接是否激活
const isLinkActive = computed(() => {
  return editor.value?.isActive('link') ?? false;
});

// 检查是否有任意级别的标题激活
const isAnyHeadingActive = computed(() => {
  return editor.value?.isActive('headingBlock') ?? false;
});

// 获取当前标题级别
const currentHeadingLevel = computed(() => {
  if (!editor.value) return null;
  for (let level = 1; level <= 6; level++) {
    if (editor.value.isActive('headingBlock', { level })) {
      return level;
    }
  }
  return null;
});

// 菜单选中值：普通正文块映射为明确非空选项值，供菜单勾选与点击回调使用。
const currentHeadingMenuValue = computed(() => (
  toFloatingToolbarHeadingMenuValue(currentHeadingLevel.value)
));

// 获取当前标题文本（用于按钮提示）
const currentHeadingText = computed(() => {
  if (currentHeadingLevel.value) {
    return editorMessage('editor.floatingToolbar.headingWithLevel', { level: currentHeadingLevel.value });
  }
  return editorMessage('editor.floatingToolbar.heading');
});

// 切换加粗
const toggleBold = () => {
  if (editor.value) {
    editor.value.chain().focus().toggleBold().run();
  }
};

// 切换斜体
const toggleItalic = () => {
  if (editor.value) {
    editor.value.chain().focus().toggleItalic().run();
  }
};

// 切换删除线
const toggleStrikethrough = () => {
  if (editor.value) {
    editor.value.chain().focus().toggleStrike().run();
  }
};

// 切换行内代码
const toggleInlineCode = () => {
  if (editor.value) {
    editor.value.chain().focus().toggleMark('code').run();
  }
};

function normalizeLinkUrl(rawUrl) {
  const trimmed = rawUrl.trim();
  if (!trimmed) return '';
  if (/^(javascript|vbscript|data):/i.test(trimmed)) return null;
  if (/^(https?:|mailto:|\/|#)/i.test(trimmed)) return trimmed;
  return `https://${trimmed}`;
}

// 打开链接面板时记下选区：输入框拿到焦点后编辑器失焦，应用时要回到这段文字。
const prepareLinkPanel = () => {
  const { from, to } = editor.value.state.selection;
  savedLinkSelection = { from, to };
  linkDraft.value = editor.value.getAttributes('link')?.href ?? '';
};

// 先关面板再改文档：关闭会把焦点还给触发按钮，放在后面会把编辑器刚拿回的焦点抢走。
const applyLinkOnEnter = (event, close) => {
  // 拼音选字时的回车是上屏，不能拿组字中的地址去应用。
  if (event.isComposing) return;
  event.preventDefault();
  event.stopPropagation();
  applyLink(close);
};

const applyLink = (close) => {
  const normalized = normalizeLinkUrl(linkDraft.value);
  if (normalized === null) {
    notificationStore.show(editorMessage('editor.floatingToolbar.toast.invalidLink'), 'warning');
    return;
  }
  close();
  const chain = editor.value.chain().focus().setTextSelection(savedLinkSelection);
  if (normalized) chain.setLink({ href: normalized }).run();
  else chain.unsetLink().run();
};

const removeLink = (close) => {
  close();
  editor.value.chain().focus().setTextSelection(savedLinkSelection).unsetLink().run();
};

const handleMoreFormatSelect = (value) => {
  const ed = editor.value;
  if (!ed) return;
  if (value === 'clearFormat') {
    ed.chain().focus().unsetAllMarks().run();
    return;
  }
  if (value === 'inlineMath') {
    const { state, view } = ed;
    const inlineLatexType = state.schema.nodes.inlineLatex;
    if (!inlineLatexType) return;
    const { from, to, empty } = state.selection;
    const selectedText = empty ? '' : state.doc.textBetween(from, to).trim();
    const latexSource = selectedText || 'x';
    const node = inlineLatexType.create({ id: generateBlockId(), latexSource });
    const tr = state.tr.replaceSelectionWith(node);
    view.dispatch(tr);
    ed.commands.focus();
  }
};

// 同步当前选区颜色：用于更新工具栏「A」图标和清除按钮状态
const syncCurrentTextColor = () => {
  if (!editor.value) {
    currentTextColor.value = null;
    selectionHasTextColor.value = false;
    return;
  }

  const { state } = editor.value;
  const { selection } = state;
  const from = selection?.from ?? null;
  const to = selection?.to ?? null;

  if (from == null || to == null) {
    currentTextColor.value = null;
    selectionHasTextColor.value = false;
    return;
  }

  // 情况 1：折叠光标，优先读取 storedMarks / 光标所在位置的 mark
  if (selection.empty) {
    const marks = state.storedMarks || selection.$from.marks();
    const textColorMark = marks?.find(mark => mark.type.name === 'textColor');
    if (textColorMark) {
      currentTextColor.value = textColorMark.attrs.color || null;
      selectionHasTextColor.value = true;
      return;
    }
  }

  // 情况 2：非折叠选区，或者光标没有 pending mark：
  // 扫描整个选区，统计所有出现过的 textColor 颜色值（包括无色状态）
  const colorSet = new Set();
  state.doc.nodesBetween(from, to, (node) => {
    if (!node.isText) return;

    const textColorMark = node.marks && node.marks.find(mark => mark.type.name === 'textColor');
    if (textColorMark && textColorMark.attrs?.color) {
      colorSet.add(textColorMark.attrs.color);
    } else {
      // 记录无色状态
      colorSet.add(null);
    }
    return;
  });

  // colorSet 中包含所有颜色值（可能有 null，表示无色）

  // 计算是否允许清除：只要有任意非 null 的颜色，就允许清除
  let hasAnyColor = false;
  for (const c of colorSet) {
    if (c !== null) {
      hasAnyColor = true;
      break;
    }
  }
  selectionHasTextColor.value = hasAnyColor;

  if (colorSet.size === 0) {
    // 理论上不太可能（只要有文本节点就会有记录），防守一下
    currentTextColor.value = null;
    return;
  }

  if (colorSet.size === 1) {
    // 只有一种状态
    const [onlyState] = Array.from(colorSet);
    // 如果是 null (纯无色)，currentTextColor = null
    // 如果是 'red' (纯红色)，currentTextColor = 'red'
    currentTextColor.value = onlyState;
  } else {
    // 多种状态（例如：红+蓝，或者 红+无色），统一回退为默认色
    currentTextColor.value = null;
  }
};

// 同步当前选区高亮：用于更新工具栏高亮指示器和清除按钮状态
const syncCurrentTextHighlight = () => {
  if (!editor.value) {
    currentTextHighlight.value = null;
    selectionHasTextHighlight.value = false;
    return;
  }

  const { state } = editor.value;
  const { selection } = state;
  const from = selection?.from ?? null;
  const to = selection?.to ?? null;

  if (from == null || to == null) {
    currentTextHighlight.value = null;
    selectionHasTextHighlight.value = false;
    return;
  }

  // 情况 1：折叠光标，优先读取 storedMarks / 光标所在位置的 mark
  if (selection.empty) {
    const marks = state.storedMarks || selection.$from.marks();
    const highlightMark = marks?.find(mark => mark.type.name === 'textHighlight');
    if (highlightMark) {
      currentTextHighlight.value = highlightMark.attrs.color || null;
      selectionHasTextHighlight.value = true;
      return;
    }
  }

  // 情况 2：非折叠选区，或者光标没有 pending mark：
  // 扫描整个选区，统计所有出现过的 textHighlight 颜色值（包括无高亮状态）
  const highlightSet = new Set();
  state.doc.nodesBetween(from, to, (node) => {
    if (!node.isText) return;

    const highlightMark = node.marks && node.marks.find(mark => mark.type.name === 'textHighlight');
    if (highlightMark && highlightMark.attrs?.color) {
      highlightSet.add(highlightMark.attrs.color);
    } else {
      // 记录无高亮状态
      highlightSet.add(null);
    }
    return;
  });

  // 计算是否允许清除：只要有任意非 null 的高亮，就允许清除
  let hasAnyHighlight = false;
  for (const h of highlightSet) {
    if (h !== null) {
      hasAnyHighlight = true;
      break;
    }
  }
  selectionHasTextHighlight.value = hasAnyHighlight;

  if (highlightSet.size === 0) {
    currentTextHighlight.value = null;
    return;
  }

  if (highlightSet.size === 1) {
    // 只有一种状态
    const [onlyState] = Array.from(highlightSet);
    currentTextHighlight.value = onlyState;
  } else {
    // 多种状态，统一回退为默认
    currentTextHighlight.value = null;
  }
};

// 处理颜色变化（实时更新 UI 状态）
const handleInlineColorChange = (value) => {
  currentTextColor.value = value;
};

// 应用颜色：与链接一样先关面板，让编辑器最后拿到焦点
const commitInlineColor = (value, close) => {
  close();
  editor.value.chain().focus().setTextColor(value).run();
};

// 清除颜色
const clearInlineColor = (close) => {
  close();
  editor.value.chain().focus().setTextColor(null).run();
  currentTextColor.value = null;
};

// 处理高亮变化（实时更新 UI 状态）
const handleInlineHighlightChange = (value) => {
  currentTextHighlight.value = value;
};

// 应用高亮
const commitInlineHighlight = (value, close) => {
  close();
  editor.value.chain().focus().setTextHighlight(value).run();
};

// 清除高亮
const clearInlineHighlight = (close) => {
  close();
  editor.value.chain().focus().setTextHighlight(null).run();
  currentTextHighlight.value = null;
};

// 计算器件小圆点颜色（如果为空则使用默认 Secondary 颜色）
const currentTextColorCssValue = computed(() => {
  if (!currentTextColor.value) {
    return 'var(--color-text-secondary)';
  }
  const blockTextTokenPrefix = '--block-text-';
  const raw = currentTextColor.value.endsWith('_text')
    ? currentTextColor.value.slice(0, -'_text'.length)
    : currentTextColor.value;
  return `var(${blockTextTokenPrefix}${raw})`;
});

// 计算高亮器件小圆点背景色（与 TextHighlightMark 的渲染逻辑保持一致）
const currentHighlightCssValue = computed(() => {
  if (!currentTextHighlight.value) {
    return 'var(--color-text-secondary)';
  }
  const raw = String(currentTextHighlight.value);

  let cssVarName;
  let mixRatio = '20%'; // 默认与面板一致：20% 颜色 + 80% 透明

  if (raw.startsWith('bright_')) {
    // 高亮色：使用 --highlight-bright-* 变量
    const colorName = raw.slice('bright_'.length);
    cssVarName = `--highlight-bright-${colorName}`;
    // 整体提升高亮色的混合比例，实现高饱和度荧光效果
    // 黄色特判：为了达到 Word 荧光黄效果，给予更高的不透明度 (60%)
    // 其他亮色：50%
    mixRatio = colorName === 'yellow' ? '60%' : '50%';
  } else if (raw.endsWith('_text')) {
    // 普通文字色：去掉 '_text' 后缀，使用 --block-text-*
    const colorKey = raw.slice(0, -'_text'.length);
    cssVarName = `--block-text-${colorKey}`;
    mixRatio = '20%';
  } else {
    // 兜底：尝试按 block-text 变量处理
    cssVarName = `--block-text-${raw}`;
  }

  return `color-mix(in srgb, var(${cssVarName}) ${mixRatio}, transparent)`;
});

const cleanupEditorSelectionListener = () => {
  if (typeof detachSelectionUpdateListener === 'function') {
    detachSelectionUpdateListener();
    detachSelectionUpdateListener = null;
  }
};

const setupEditorSelectionListener = () => {
  cleanupEditorSelectionListener();
  const currentEditor = editor.value;
  if (!currentEditor || typeof currentEditor.on !== 'function') {
    return;
  }
  // 选区变了只刷新颜色指示；展开的菜单由共享按钮在点到别处时收起，应用时作用于当前选区（链接用打开时记下的选区）。
  const handleSelectionUpdate = () => {
    syncCurrentTextColor();
    syncCurrentTextHighlight();
  };
  currentEditor.on('selectionUpdate', handleSelectionUpdate);
  // Tiptap on 返回 Editor 本身；必须用同一 callback 解除旧文稿订阅。
  detachSelectionUpdateListener = () => currentEditor.off('selectionUpdate', handleSelectionUpdate);
};

watch(
  editor,
  () => {
    setupEditorSelectionListener();
    syncCurrentTextColor();
    syncCurrentTextHighlight();
  },
  { immediate: true }
);

onBeforeUnmount(() => {
  cleanupEditorSelectionListener();
});

// 选择标题级别（与 Markdown 命令条共用同一条规则；正文选项映射为 null 转回普通段落）
const selectHeadingLevel = (value) => {
  applyHeadingLevel(editor.value, parseFloatingToolbarHeadingOption(value));
};

const annotateSelection = () => {
  const target = resolveAnnotationTarget(editor.value.state);
  if (target) editor.value.emit('requestAnnotationCreate', target);
};

const handleAiQuote = () => {
  const ed = editor.value;
  if (!ed) {
    console.warn('[TextSelectionToolbar] editor 不可用，无法采集引用');
    return;
  }

  const { state } = ed;
  const { selection } = state;
  if (!selection || selection.empty) {
    notificationStore.show(editorMessage('editor.floatingToolbar.toast.noSelection'), 'warning');
    return;
  }

  const { from, to } = selection;
  const rawText = state.doc.textBetween(from, to, '\n');
  const text = rawText.trim();

  if (!text) {
    notificationStore.show(editorMessage('editor.floatingToolbar.toast.emptySelection'), 'warning');
    return;
  }

  // 生成引用预览文案：「开头片段 … 结尾片段」
  const MAX_PREVIEW_LENGTH = 60;
  const EDGE_LENGTH = 24;
  let previewText = text;

  if (text.length > MAX_PREVIEW_LENGTH) {
    const head = text.slice(0, EDGE_LENGTH);
    const tail = text.slice(-EDGE_LENGTH);
    previewText = `${head} … ${tail}`;
  }

  addComposerReference({
    text,
    pluginId: 'platform',
    kind: 'text-selection',
    // 预留 source 元数据字段，后续可以补充 docId/blockId/offset 等信息
    previewText,
    source: {},
  });

};
</script>
