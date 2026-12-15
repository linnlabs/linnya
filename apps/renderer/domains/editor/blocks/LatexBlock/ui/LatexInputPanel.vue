<template>
  <Teleport
    v-if="latexStore.isPanelVisible && latexStore.targetNodeId === null && latexStore.referenceElement"
    :to="latexStore.referenceElement"
  >
    <LatexBlockPreview :source="latexStore.currentSource" @mousedown.prevent @activate="handleSubmit" />
  </Teleport>
  <!-- 进出场用共享的下拉过渡：从贴着公式的那个角长出来，翻到上方时原点跟着换。 -->
  <DropdownTransition>
    <div
      ref="panelContainerRef"
      v-if="latexStore.isPanelVisible"
      class="latex-input-panel"
      :style="panelStyle"
      @keydown.esc="handleEscapeKey"
    >
      <div class="latex-panel-main-content">
        <textarea
          ref="inputRef"
          :value="latexStore.currentSource" 
          @input="handleInput"
          @keydown.enter="handleEnterKey"
          class="latex-panel-textarea"
          :placeholder="editorMessage('editor.latexBlock.input.placeholder')"
          spellcheck="false"
        ></textarea>
        <div class="latex-panel-buttons">
          <BaseButton variant="plain" tone="accent" @click="handleSubmit" :disabled="!latexStore.isSourceValid">{{ editorMessage('editor.latexBlock.input.confirm') }}</BaseButton>
          <BaseButton variant="plain" @click="handleCancel">{{ editorMessage('editor.latexBlock.input.cancel') }}</BaseButton>
        </div>
      </div>
      <div v-if="!latexStore.isSourceValid && latexStore.currentSource.trim() !== ''" class="latex-panel-error">
        {{ editorMessage('editor.latexBlock.input.invalidFormula') }}
      </div>
      <!-- ++ 新增符号面板 ++ -->
      <SymbolPalette @insert-symbol="handleInsertSymbol" />
    </div>
  </DropdownTransition>
</template>

<script setup>
import { ref, computed, watch, nextTick } from 'vue';
import { NodeSelection, Selection } from '@tiptap/pm/state';
import { useLatexEditorStore } from '../store/latexEditor';
import { useLatexEditorActions } from '../runtime';
import { NodeFinder } from '../../../extensions/position/NodeFinder';
import SymbolPalette from './SymbolPalette.vue';
import LatexBlockPreview from './LatexBlockPreview.vue';
import { useEditorLocalization } from '../../../ui/useEditorLocalization';
import { useIsBlockActionMenuOpen } from '../../../features/blockActionMenu/readModel';
import { applyTextareaAutoResize, BaseButton, DropdownTransition, useAnchoredPosition, useFrameBatch } from '@linnya/renderer-ui';

// --- Store and Editor ---
const latexStore = useLatexEditorStore();
const latexActions = useLatexEditorActions();
const { editorMessage } = useEditorLocalization();

// --- Refs ---
const panelContainerRef = ref(null);
const inputRef = ref(null);

// --- Computed Properties ---
// 面板贴在公式下方 8px（与其他锚点浮层一致），放不下时翻到上方；打开期间跟随滚动。
const anchored = useAnchoredPosition({
  anchor: () => latexStore.referenceElement,
  floating: panelContainerRef,
  open: () => latexStore.isPanelVisible,
  placement: { side: 'bottom', align: 'start', gap: 8, viewportMargin: 5 },
});
const panelStyle = computed(() => ({ ...anchored.style.value, zIndex: 1100 }));

// --- Event Handlers ---
const handleInput = (event) => {
  latexStore.updateSource(event.target.value);
  autoResizeTextarea(); // Resize on input
};

/**
 * ++ 新增：处理符号插入的函数 ++
 * @param {object} symbolData - 包含 { insert: string, moveCursor?: number } 的对象
 */
const handleInsertSymbol = (symbolData) => {
  const { insert, moveCursor } = symbolData;
  const textarea = inputRef.value;
  if (!textarea) return;

  const start = textarea.selectionStart;
  const end = textarea.selectionEnd;
  const currentText = textarea.value;

  // 构造新文本
  const newText = currentText.substring(0, start) + insert + currentText.substring(end);
  
  // 更新 store
  latexStore.updateSource(newText);
  
  // 使用 nextTick 确保 DOM 更新后再设置光标和焦点
  nextTick(() => {
    // 计算新的光标位置
    const newCursorPos = start + insert.length + (moveCursor || 0);
    
    textarea.value = newText; // 强制更新 textarea 值，防止延迟
    textarea.selectionStart = newCursorPos;
    textarea.selectionEnd = newCursorPos;
    textarea.focus(); // 重新聚焦
    autoResizeTextarea(); // 调整大小
  });
};

const handleEscapeKey = (event) => {
  // 拼音选字时按 Esc 是取消候选，不是放弃公式。
  if (event.isComposing) return;
  event.preventDefault();
  handleCancel();
};

const handleEnterKey = (event) => {
  // 组字中的回车是上屏，这时提交会丢掉正在输入的文字。
  if (event.isComposing) return;
  if (!event.shiftKey) {
    // 只按了 Enter：阻止默认换行并提交
    event.preventDefault(); 
    handleSubmit();
  } else {
    // 按了 Shift+Enter：允许默认换行
    // 触发一次 resize 检查，因为默认换行可能需要调整高度
    nextTick(() => {
        autoResizeTextarea();
    });
  }
};

const restoreEditorFocus = (editor, nodeIdToFocusAfter) => {
  nextTick(() => {
    if (!editor || editor.isDestroyed) return;

    const nodeInfo = nodeIdToFocusAfter && new NodeFinder(editor).findNodeById(nodeIdToFocusAfter);
    const { state, view } = editor;
    if (nodeInfo) {
      const $after = state.doc.resolve(nodeInfo.pos + nodeInfo.node.nodeSize);
      // 块公式末尾仍在 rootBlock 内。先向后找正文，文末选中外层块以复用 Enter 续写。
      const selection = Selection.findFrom($after, 1, true) ?? NodeSelection.create(state.doc, $after.before());
      view.dispatch(state.tr.setSelection(selection).scrollIntoView());
    }
    view.focus();
  });
};

// +++ NEW: Central Submit Handler +++
const handleSubmit = async () => {
  const editor = latexStore.editorInstance;
  
  if (!editor) {
    console.warn('[LatexInputPanel] Cannot submit: Editor instance missing.');
    latexActions.hidePanel();
    return;
  }
  
  const success = await latexActions.submitCurrentLatex();
  
  latexActions.hidePanel();
  
  if (success) {
    nextTick(() => {
       editor.view.focus(); 
    });
  }
};

const handleCancel = async () => {
  const editor = latexStore.editorInstance;
  const nodeId = latexStore.targetNodeId;
  // 行内公式仍在插入时就有节点。新建块只有预览，取消时保留原选区即可。
  if (nodeId && editor && !latexStore.originalSource && !latexStore.currentSource) {
    const nodeInfo = new NodeFinder(editor).findNodeById(nodeId);
    if (nodeInfo?.node.type.name === 'inlineLatex') {
      editor.chain().focus().deleteRange({ from: nodeInfo.pos, to: nodeInfo.pos + nodeInfo.node.nodeSize }).run();
    }
  }

  await latexActions.cancelEdit();

  restoreEditorFocus(editor, nodeId);
};

// Handle click outside
const handleClickOutside = (event) => {
  if (panelContainerRef.value && !panelContainerRef.value.contains(event.target)) {
    if (latexStore.referenceElement && latexStore.referenceElement.contains(event.target)) {
      return; 
    }
    handleSubmit();
  }
};

// 面板层级高于块菜单。右键手柄打开菜单时没有外部点击事件，这里按与点击面板外部相同的结果收尾：提交并关闭。
const blockActionMenuOpen = useIsBlockActionMenuOpen();
watch(blockActionMenuOpen, (open) => {
  if (open && latexStore.isPanelVisible) void handleSubmit();
});

// --- Utilities ---
const autoResizeTextarea = () => {
  const textarea = inputRef.value;
  if (textarea) {
    applyTextareaAutoResize(textarea);
  }
};

// --- Watchers and Lifecycle ---
watch(() => latexStore.isPanelVisible, (visible, _, onCleanup) => {
  if (!visible) return;
  // 打开面板的点击已经经过捕获阶段，面板关闭时同步撤掉监听。
  document.addEventListener('click', handleClickOutside, true);
  onCleanup(() => {
    focusPanel.cancel();
    document.removeEventListener('click', handleClickOutside, true);
  });
});

// 格式栏插入公式时，Tiptap 的 focus 命令已经排好下一帧聚焦正文。
// 定位完成后在同一帧排到它后面，避免用户开始输入时焦点又被正文拿走。
const focusPanel = useFrameBatch(() => {
  inputRef.value?.focus();
  inputRef.value?.select();
  autoResizeTextarea();
});

watch(anchored.isPositioned, (ready) => {
  if (ready) focusPanel.request();
}, { flush: 'post' });

watch(() => latexStore.currentSource, (newSource, oldSource) => {
    if (newSource !== oldSource) {
      nextTick(() => {
          autoResizeTextarea();
      });
    }
}, { immediate: false });

</script>
