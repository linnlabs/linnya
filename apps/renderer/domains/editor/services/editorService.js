// src/renderer/app/services/editorService.js
// 该文件封装了与编辑器状态和文件内容交互的核心业务逻辑。

import { scheduleEditorIdleTask } from '../ui/scheduling/editorIdleScheduler';
import { documentSaveNotificationKey } from '@/app/notification';
import { resolveCurrentUserFacingMessage, resolveErrorUserMessage } from '@app/localization';
import { errorToString } from '@linnya/foundation';
import { nextTick } from 'vue';
import { countDocumentTextUnits } from '@linnya/markdown-document-core/document-text-units';
import { useEditorDocumentSettingsStore } from '../features/DocumentSettings';
// Pending Revisions 相关逻辑通过门面模块集中导出，保持调用方路径简洁
import { beginMarkdownDocumentSession, loadMarkdownDocumentSession, restoreReadingPosition } from '../features/document-session';
// 首开性能指标采集
import {
  resetOpenPerf,
  markPerf,
  measurePerf,
  setDocInfo,
  finalizeOpenPerf,
} from '../ui/services/editorOpenPerf';
import {
  getFlag,
  setLargeDocumentShellModeForOwner,
  setVirtualRootBlockRenderingActiveForOwner,
} from '../ui/services/editorFeatureFlags';
import {
  LARGE_DOCUMENT_ROOT_BLOCK_THRESHOLD,
  loadParsedDocumentAtomically,
} from './editorDocumentStateLoader';
import { prepareEditorStateForDocumentReload } from './editorDocumentReloadState';
import {
  prepareInitialRenderVirtualizationState,
  resetRenderVirtualizationBlockHeightCache,
  shouldEnableVirtualRootBlockRendering,
} from '../features/RenderVirtualization/internal';
import { resetOutlinePresence } from '../features/outline/store/useOutlineRuntimeState';

// 中文备注：文本长度口径必须统一，禁止在各处复制粘贴不同实现。
// 这里直接从 ProseMirror 节点取计入字数的文字，不转 JSON；后端保存时用同一个函数，两处字数一致。

// 原子替换文档会复用 Editor。每个实例只统计最后装入的一份正文。
const pendingCharacterCounts = new WeakMap();

/** 装载必须可等待：文件切换直到基线、Pending 和 UI 状态全部安装后才完成。 */
export async function loadDocumentFromDatabase({ editor, stores, documentId, documentName, throwIfCancelled, openSignal }) {
  const { fileStore, notificationStore, annotationStore: annotationStoreRef } = stores;
  const editorDocumentSettings = useEditorDocumentSettingsStore();
  const scheduleCharacterCount = () => {
    pendingCharacterCounts.get(editor)?.();
    const release = () => {
      editor.off('destroy', cancel);
      pendingCharacterCounts.delete(editor);
    };
    const task = scheduleEditorIdleTask(() => {
      release();
      if (!editor.isDestroyed && fileStore.currentFilePath === documentId) {
        editorDocumentSettings.setCharacterCount(countDocumentTextUnits(editor.state.doc));
      }
    });
    const cancel = () => {
      task.cancel();
      release();
    };
    pendingCharacterCounts.set(editor, cancel);
    editor.on('destroy', cancel);
  };
  const refreshKey = `markdown.refresh:${documentId}`;
  const revisionKey = `markdown.commit:${documentId}`;
  const session = beginMarkdownDocumentSession(editor, documentId, {
    setDirty: dirty => fileStore.setDirty(dirty),
    // 刷新或修订提交可能遇到本地草稿与远端的合并冲突；错误带 userMessage 时显示当前语言的产品说明，
    // 没有时沿用错误原文，避免刷新入口丢掉后端已给出的原因或把内部编号露给用户。
    reportError: (error, operation) => {
      const recoveryKey = operation === 'commit' ? revisionKey : fileStore.isDirty ? refreshKey : undefined;
      notificationStore.show(
        resolveErrorUserMessage(error, resolveCurrentUserFacingMessage) ?? errorToString(error),
        'error',
        { recoveryKey },
      );
    },
    onOperationSucceeded: operation => {
      // 成功写入也安装了最新基线。抽成笔记、处理修订均可绕过文件管理器直接提交正文。
      notificationStore.hide(refreshKey);
      if (operation !== 'refresh') notificationStore.hide(documentSaveNotificationKey(documentId));
      // 普通保存并未执行用户的修订决定，不能据此撤下决策失败。
      if (operation === 'commit') notificationStore.hide(revisionKey);
    },
    onSnapshotInstalled: () => {
      annotationStoreRef.value?.loadAnnotations();
      // 原子安装快照不触发输入 update；接受/拒绝修订和刷新也须同步展示字数。
      scheduleCharacterCount();
    },
    // 每次完整快照都使用同一安装策略，刷新/提交后也不能瞬间水合整个大文档。
    loadBaseline: (document, { isReload, initialBlockId }) => {
      const rootBlockCount = document.childCount;
      const virtual = shouldEnableVirtualRootBlockRendering({ flagEnabled: getFlag('virtualRootBlockRendering'), rootBlockCount });
      setLargeDocumentShellModeForOwner(editor, getFlag('autoRootBlockShellForLargeDocuments') && rootBlockCount >= LARGE_DOCUMENT_ROOT_BLOCK_THRESHOLD);
      setVirtualRootBlockRenderingActiveForOwner(editor, virtual.enabled);
      resetRenderVirtualizationBlockHeightCache(editor);
      // 中文说明：direct-state 原子换态会原地复用同 blockId 的 RootBlock NodeView（大文档裸 DOM 与小文档 Vue 视图皆然），
      // 它们的运行时句柄由各自创建/改 id/销毁生命周期维护，不能在换态前整表清空，否则复用块的 BlockChromeHost 无法找到挂载锚点。
      resetOutlinePresence();
      setDocInfo({ rootBlockCount });
      loadEditorDocumentContent({
        editor,
        document,
        enableVirtualRootBlockRendering: virtual.enabled,
        preserveReloadState: isReload,
        initialBlockId,
      });
    },
  });
  resetOpenPerf();
  markPerf('load:start');
  await nextTick();
  const installed = await loadMarkdownDocumentSession(editor, session, throwIfCancelled, openSignal);
  throwIfCancelled?.();
  if (!installed) throw new Error('文档加载已被新的会话替代');
  fileStore.setFilePath(documentId, documentName);
  markPerf('load:end');
  measurePerf('load:start', 'load:end', 'totalLoadMs');
  finalizeOpenPerf();
  // 回到看过的文档时恢复离开时的阅读位置与选区（不计入打开耗时）；等它完成再返回，调用方随后的跳转不会被盖掉。
  await restoreReadingPosition(editor, documentId);
}

/**
 * 首开文档内容加载入口。
 *
 * 中文说明：
 * - 所有完整文档先用生产 schema 严格解析，再原子切换 EditorState；
 * - 大文档只是在同一能力上增加 direct-state DOM detach 性能策略；
 * - schema 或状态切换失败会保留旧文档并直接终止，禁止回退到宽松 setContent。
 */
function loadEditorDocumentContent({
  editor,
  document,
  enableVirtualRootBlockRendering = false,
  preserveReloadState = false,
  initialBlockId,
}) {
  loadParsedDocumentAtomically(editor, document, {
    keepFocus: preserveReloadState,
    prepareState: (state, { previousState }) => {
      const prepared = prepareInitialRenderVirtualizationState(state, {
        enabled: enableVirtualRootBlockRendering,
        initialBlockId,
        ...(preserveReloadState ? { previousState } : {}),
      });
      return preserveReloadState
        ? prepareEditorStateForDocumentReload(prepared, previousState)
        : prepared;
    },
  });
}
