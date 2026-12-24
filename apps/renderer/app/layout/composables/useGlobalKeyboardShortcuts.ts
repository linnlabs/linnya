/**
 * 全局键盘快捷键处理 composable
 * 
 * 职责：
 * - 处理全局快捷键（保存、查找等）
 * - 管理键盘事件监听器的生命周期
 */

import { onMounted, onBeforeUnmount } from 'vue';
import { isModalOverlayOpen } from '@linnya/renderer-ui';
import { isMacPlatform } from '@/shared/utils/platform';
import { useUIStore } from '@/shared/stores/ui';
import { useFileStore } from '@/app/active-document';
import { documentSaveNotificationKey, useNotificationStore } from '@/app/notification';
import { requestSave } from '@/domains/workspace/services/file-manager/index';
import { useLayoutLocalization } from '@/app/layout/composables/useLayoutLocalization';

/**
 * 判断键盘事件是否命中纯主修饰键（Mac 为 Cmd、非 Mac 为 Ctrl）加单个字母键。
 *
 * 中文说明：
 * - 大写锁定开启时 event.key 会变为大写字母（'F' / 'S'），统一转小写比较以免快捷键失效；
 * - 显式排除 Shift、Alt 及相反主修饰键，避免把 Cmd+Shift+F/S 或 macOS 全屏快捷键 Ctrl+Cmd+F 误判为查找/保存。
 */
function matchesPrimaryLetterShortcut(
  event: KeyboardEvent,
  letter: 'f' | 's',
  isMac: boolean,
): boolean {
  const hasPrimaryModifier = isMac
    ? event.metaKey && !event.ctrlKey
    : event.ctrlKey && !event.metaKey;
  if (!hasPrimaryModifier || event.shiftKey || event.altKey) {
    return false;
  }
  return event.key.toLowerCase() === letter;
}

/**
 * 全局键盘快捷键 composable
 * 
 * 自动在组件挂载时注册监听器，卸载时清理
 */
export function useGlobalKeyboardShortcuts() {
  const uiStore = useUIStore();
  const fileStore = useFileStore();
  const notificationStore = useNotificationStore();
  const { layoutMessage } = useLayoutLocalization();

  /**
   * 全局快捷键事件处理器
   */
  const handleGlobalKeyDown = async (event: KeyboardEvent) => {
    const isMac = isMacPlatform();
    const isModF = matchesPrimaryLetterShortcut(event, 'f', isMac);
    const isModS = matchesPrimaryLetterShortcut(event, 's', isMac);
    
    // 处理保存快捷键 (Ctrl+S / Cmd+S)
    if (isModS) {
      event.preventDefault(); // 阻止浏览器默认的保存行为
      // 弹窗里的改动由弹窗自己提交；在弹窗里按 ⌘S 不保存背后的文档，也不提示没有打开的文件。
      if (isModalOverlayOpen()) return;
      await handleSaveShortcut();
      return;
    }
    
    // 处理查找快捷键 (Ctrl+F / Cmd+F)
    if (isModF) {
      handleFindShortcut(event);
    }
  };

  /**
   * 处理保存快捷键
   */
  const handleSaveShortcut = async () => {
    // 检查是否有文件打开
    if (!fileStore.hasOpenFile && !fileStore.isDirty) {
      notificationStore.show(layoutMessage('layout.shortcuts.save.noOpenFile'), 'warning');
      return;
    }
    
    // 如果正在保存，则提示用户
    if (fileStore.isSaving) {
      notificationStore.show(layoutMessage('layout.shortcuts.save.saving'), 'info');
      return;
    }
    
    const documentId = fileStore.currentFilePath;
    try {
      await requestSave('manual');
    } catch (error) {
      console.error('[useGlobalKeyboardShortcuts] 调用 requestSave(manual) 时发生未预期的错误:', error);
      notificationStore.show(
        layoutMessage('layout.shortcuts.save.unexpectedError'),
        'error',
        documentId ? { recoveryKey: documentSaveNotificationKey(documentId) } : { persistent: true },
      );
    }
  };

  /**
   * 处理查找快捷键
   */
  const handleFindShortcut = (event: KeyboardEvent) => {
    // 弹窗盖着编辑器时不在背后打开查找面板：面板的输入框会把焦点从弹窗里抢走。
    if (isModalOverlayOpen()) return;

    // 检查当前焦点元素
    const activeElement = document.activeElement as HTMLElement | null;
    const tagName = activeElement?.tagName?.toLowerCase();
    
    // 如果焦点在输入框、文本域或其他可编辑元素中，检查是否在编辑器内
    if (tagName === 'input' || tagName === 'textarea' || activeElement?.isContentEditable) {
      // 检查是否在编辑器内（ProseMirror 编辑器）
      const isInEditor = activeElement?.closest('.ProseMirror');
      if (!isInEditor) {
        // 不在编辑器内的输入框，不处理
        return;
      }
    }
    
    // 打开查找替换面板
    event.preventDefault();
    const editor = uiStore.getEditor();
    const store = editor?.storage?.findReplaceStore;
    if (store) {
      store.showPanel();
    }
  };

  // 生命周期：挂载时注册，卸载时清理
  onMounted(() => {
    window.addEventListener('keydown', handleGlobalKeyDown);
  });

  onBeforeUnmount(() => {
    window.removeEventListener('keydown', handleGlobalKeyDown);
  });

  return {
    handleGlobalKeyDown,
    handleSaveShortcut,
    handleFindShortcut,
  };
}
