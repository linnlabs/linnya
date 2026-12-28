<!-- src/renderer/components/EditorContext.vue -->

<template>
  <!-- 将内容直接放入 template 片段 -->
  <!-- slot 将渲染 EditorContent -->
    <slot :editor="editor"></slot>
</template>

<script setup>
// ================================================================================
// 导入区域：按类型分组
// ================================================================================

// --- Vue 核心库导入 ---
import { nextTick, onBeforeUnmount, onMounted, provide, ref, watch } from 'vue'

// --- Tiptap 和 ProseMirror 相关导入 ---
// [REMOVED] - 大部分 Tiptap 扩展导入已被移至 editorFactory.js

// --- Pinia 状态管理导入 ---
import { useFileStore } from '@/app/active-document'
import { useUIStore } from '../../../shared/stores/ui'
import { useFindReplaceStore } from '../features/FindReplace'

// --- 特性模块导入 ---
import { EDITOR_COMMENTS_KEY } from '../features/Annotation/definitions/editorComments'
import { useEditorComments } from '../features/Annotation/ui/useEditorComments'

// --- 核心应用模块导入 ---
import { createEditor } from '../core/editorFactory'
import { NODE_GROUPS } from '../extensions/core/schema'

// --- 共享模块导入 ---
// Utils
import {
  GET_BLOCK_VISIBILITY_REF_KEY,
  GET_BLOCK_VISIBILITY_STATE_KEY,
  REGISTER_BLOCK_VISIBILITY_KEY,
  UNREGISTER_BLOCK_VISIBILITY_KEY,
} from './composables/useBlockVisibilityManager'
import {
  RENDER_VIRTUALIZATION_KEEP_ALIVE_PORT_KEY,
  RENDER_VIRTUALIZATION_ENGINE_KEY,
} from '../features/RenderVirtualization'
import { setupEditorVirtualizationRuntime } from './runtime/setupEditorVirtualizationRuntime'
import { EDITOR_KEY } from '../core/tokens'
// +++ 块操作菜单：通过副作用导入自动注册，无需手动调用 +++
import '../features/blockActionMenu'
// 浮动工具栏：注册入口
import { registerCommonToolbarProvider, registerBlockToolbarProvider } from '../features/floating-toolbar/registry';
import { commonTextSelectionProvider } from '../features/floating-toolbar/providers/commonTextSelectionProvider';
import { tableToolbarProvider } from '../blocks/TableBlock/toolbar/tableToolbarProvider';
import { requestSave } from '../../workspace/services/file-manager/index';
// ✅ Workspace ref（短引用）快照同步：让“AI 引用段落”可以反解到 blockId 并跳转
import { setupBlockRefSnapshotSync } from '../shared/utils/blockRefSnapshotSync';
import { matchesAiWritingShortcut } from '../features/AiWriting/keyboard/AiInteraction';

// ================================================================================
// 状态与初始化区域
// ================================================================================

// --- UI 状态管理 ---
const uiStore = useUIStore()
const fileStore = useFileStore()
const findReplaceStore = useFindReplaceStore()

// --- 编辑器实例引用 ---
const editor = ref(null)
// +++ 新增：ref 快照同步的清理函数 +++
const cleanupBlockRefSnapshotSync = ref(null)

// --- 编辑器初始内容配置 ---
const initialContent = {
  type: 'doc',
  content: [
    {
      type: 'rootBlock',
      content: [
        {
          type: 'baseBlock',
          attrs: {
            blockType: 'base',
          },
          content: [] // 空内容
        }
      ]
    }
  ]
}

const editorVirtualizationRuntime = setupEditorVirtualizationRuntime({
  getEditor: () => editor.value,
});
const blockVisibilityManager = editorVirtualizationRuntime.blockVisibilityManager;
const renderVirtualizationEngine = editorVirtualizationRuntime.renderVirtualizationEngine;

// +++ 新增：监听文件加载事件以更新字符数 +++
// [REMOVED] This is now handled within the IPC handler
// const cleanupFileContentListener = ref(null);

// ================================================================================
// 提供依赖注入区域
// ================================================================================

// 为子组件提供编辑器实例。
// 中文说明：统一走 InjectionKey，避免字符串 key 重名或消费端用类型断言绕过注入契约。
provide(EDITOR_KEY, editor)

// 提供旧 BlockView 可见性管理入口。
// 中文说明：这条链路服务非虚拟化小文档路径，使用 typed key 避免旧字符串注入继续扩散。
provide(GET_BLOCK_VISIBILITY_STATE_KEY, blockVisibilityManager.getBlockVisibilityState);
provide(GET_BLOCK_VISIBILITY_REF_KEY, blockVisibilityManager.getBlockVisibilityRef);
provide(REGISTER_BLOCK_VISIBILITY_KEY, blockVisibilityManager.registerBlockVisibility);
provide(UNREGISTER_BLOCK_VISIBILITY_KEY, blockVisibilityManager.unregisterBlockVisibility);
provide(RENDER_VIRTUALIZATION_ENGINE_KEY, renderVirtualizationEngine);
provide(RENDER_VIRTUALIZATION_KEEP_ALIVE_PORT_KEY, renderVirtualizationEngine.keepAlivePort);

// 正文旁的评论：怎么摆、正在看和正在写哪一条，跟着当前 Editor 走，列、弹出卡片、段落图标共用。
const comments = useEditorComments(editor)
provide(EDITOR_COMMENTS_KEY, comments)

// --- 全局键盘事件处理 ---
function handleGlobalKeyDown(event) {
  // 检测 Ctrl+J 或 Cmd+J（与 AiInteraction 共用大小写无关匹配，避免大写锁定时漏拦默认行为）
  if (matchesAiWritingShortcut(event)) {
    // 检查编辑器实例是否存在且有 view 和 view.dom
    if (editor.value && editor.value.view && editor.value.view.dom) {
      // 检查事件的目标是否在编辑器 DOM 内部
      const editorDOM = editor.value.view.dom;
      if (editorDOM.contains(event.target)) {
        // 如果事件发生在编辑器内部，则不阻止默认行为，
        // 让 ProseMirror 的 handleKeyDown 处理
        return;
      }
    }
    // 如果事件发生在编辑器外部，或者编辑器还没准备好，则阻止浏览器默认行为
    event.preventDefault();
  }
}

// ================================================================================
// 生命周期钩子区域
// ================================================================================

// 在组件同步 setup/effectScope 内注册 watch，确保组件卸载时自动销毁，避免在 onMounted 的 await 之后泄漏。
watch(() => fileStore.clearEditorRequested, (newValue) => {
  if (newValue === true) {
    if (editor.value) {
      editor.value.commands.clearContent(false);
    }
    fileStore.clearEditorRequested = false;
  }
});

// --- 组件挂载钩子 ---
onMounted(async () => {
  console.log('--- [EditorContext] 1. onMounted started.');

  // +++ 新增: 注册通用文本选区浮动工具栏 Provider +++
  registerCommonToolbarProvider(commonTextSelectionProvider);
  // +++ 新增: 注册表格浮动工具栏 Provider（覆盖通用工具栏） +++
  registerBlockToolbarProvider('table', tableToolbarProvider);

  // 添加全局键盘事件监听
  document.addEventListener('keydown', handleGlobalKeyDown, { capture: true })

  // --- 新的初始化流程 ---
  // 1. 直接启动具备"监听"能力的服务。它们会等待编辑器实例。
  console.log('--- [EditorContext] 1.5. Setting up services...');
  // 2. 创建编辑器。完成后它会自动将实例发布到 uiStore。
  console.log('--- [EditorContext] 2. Calling createEditor...');
  const onEditorReady = (readyEditor) => {
    console.log('--- [EditorContext] Editor is ready.');
    editorVirtualizationRuntime.installShellRuntimeBridges();
  };

  editor.value = createEditor({
    initialContent,
    fileStore,
    uiStore,
    requestComment: comments.startDraft,
    onReadyCallback: onEditorReady,
    findReplaceStore
  });

  editorVirtualizationRuntime.scheduleEditorCreatedRefresh();

  // ------------------------------------------------------------------------------
  // Workspace ref 快照同步（关键能力）
  // ------------------------------------------------------------------------------
  // 中文说明：
  // - AI 可能会在回答中输出 [#ref] 来引用文档段落
  // - ref 由 blockId 确定性生成，因此只要维护当前文档的 blockId 列表快照，就能反解 ref -> blockId
  // - 快照同步挂在 EditorContext（文档生命周期）中，避免分散在对话/工具等模块里（高内聚低耦合）
  try {
    if (editor.value) {
      cleanupBlockRefSnapshotSync.value = setupBlockRefSnapshotSync({
        editor: editor.value,
        getDocumentId: () => fileStore.currentFilePath,
        debounceMs: 300,
      });
    }
  } catch (e) {
    console.warn('[EditorContext] 安装 blockRefSnapshotSync 失败：', e);
  }
  
  // +++ 注意：窗口关闭监听器已移至 App.vue，因为它是应用级别的事件 +++
  
  await nextTick();
  // 中文说明：EditorContext 是编辑器子树，mounted 可能早于外层 DocumentSurface
  // 真正插入 document。等到下一帧后再解析 editor-shell，避免把父级挂载时序误判
  // 为缺少滚动容器。
  await new Promise((resolve) => requestAnimationFrame(resolve));
  if (editorVirtualizationRuntime.getScrollRoot()) {
    // 中文说明：engine 在 setup 阶段可能早于 .editor-shell 挂载，首次 refresh
    // 会因为没有 scrollRoot 而只能发布空窗口。scroll 容器 ready 后主动同步一次，
    // 避免大文档 pending 必须等用户滚轮/点击后才开始 hydrate/project。
    editorVirtualizationRuntime.syncScrollRootReady();
  } else {
    console.warn('[EditorContext] 未找到 .editor-shell 元素，虚拟化窗口等不到首次刷新。');
  }

  console.log('--- [EditorContext] 6. onMounted finished.');
})

// --- 组件卸载前钩子 ---
onBeforeUnmount(async () => {
  console.log('[EditorContext] Component onBeforeUnmount hook triggered. Attempting to save current file if needed.');
  
  // +++ 在组件卸载前尝试保存 +++
  // 这可以捕获例如切换视图（如果 EditorContext 被卸载的话）导致的"页面切换"
  const shouldSave =
    !!(editor.value && !editor.value.isDestroyed && fileStore.currentFilePath) &&
    fileStore.isDirty

  if (shouldSave) {
    console.log('[EditorContext] onBeforeUnmount: 文件已修改，尝试保存...');
    await requestSave('view-switch');
    // 注意：这里的 await 可能不会完全阻塞组件卸载，取决于保存操作的异步性
    // 但它会尽力在卸载前完成或启动保存操作。
  }
  
  // 移除全局键盘事件监听
  document.removeEventListener('keydown', handleGlobalKeyDown, { capture: true })

  editorVirtualizationRuntime.cleanup();

  // 销毁编辑器并释放挂载在编辑器实例/全局对象上的引用，避免钉死整棵文档与撤销历史
  if (editor.value) {
    const destroyingEditor = editor.value;
    if (typeof destroyingEditor._tableBlockCleanup === 'function') {
      destroyingEditor._tableBlockCleanup();
      destroyingEditor._tableBlockCleanup = null;
    }
    destroyingEditor.destroy()
    // ProseMirror 会暂存最近的插件和状态。销毁视图后再解除 Tiptap 对挂载元素的引用。
    destroyingEditor.setOptions({ element: null })
    if (typeof window !== 'undefined' && window.__TIPTAP_EDITOR__ === destroyingEditor) {
      window.__TIPTAP_EDITOR__ = null;
    }
    editor.value = null
  }
  uiStore.setEditorInstance(null);

  // 清理 ref 快照同步
  if (cleanupBlockRefSnapshotSync.value && typeof cleanupBlockRefSnapshotSync.value === 'function') {
    try {
      cleanupBlockRefSnapshotSync.value()
    } catch (e) {
      console.warn('[EditorContext] 清理 blockRefSnapshotSync 失败：', e);
    }
    cleanupBlockRefSnapshotSync.value = null
  }

  // 清理自动保存
})

// ================================================================================
// 生命周期钩子区域结束
// ================================================================================
</script>
