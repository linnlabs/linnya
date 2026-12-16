import { showWorkspaceNotification } from '@plugin/renderer/workspaceRuntime';
import { getCurrentScope, inject, provide, watch, type InjectionKey } from 'vue';
import { formatGridMessage, resolveGridText, type GridTranslateFn } from '../definitions/gridMessages';
import type { useTableUndoHistory } from './useTableUndoHistory';

const tableUndoOwner: InjectionKey<boolean> = Symbol('tableUndoOwner');

/** 表格页和独立挂载的视图共用同一撤销栈，只由最外层订阅，换视图不重发。 */
export function useTableUndoNotifications(
  history: ReturnType<typeof useTableUndoHistory>,
  translate: () => GridTranslateFn,
  undo = history.undo,
) {
  if (inject(tableUndoOwner, false)) return;
  provide(tableUndoOwner, true);
  const scope = getCurrentScope();
  watch(history.deletePrompt, prompt => {
    if (!prompt) return;
    const t = translate();
    const message = prompt.kind === 'column'
      ? formatGridMessage(t, 'base.grid.column.deletedPrompt', { column: prompt.columnLabel })
      : formatGridMessage(t, 'base.grid.row.restorePrompt', { count: prompt.count });
    showWorkspaceNotification(message, 'info', {
      action: {
        label: formatGridMessage(t, prompt.kind === 'column' ? 'base.grid.action.undo' : 'base.grid.row.restoreAction'),
        async onClick() {
          // 宿主短提示可能比文档活得久。每次入栈都替换回执，即使删的是同样条数也不能撤销下一步。
          if (scope?.active && history.deletePrompt.value === prompt) await undo();
        },
      },
    });
  });
  watch(history.notice, message => {
    if (!message || history.toolbarState.value.conflict) return;
    showWorkspaceNotification(resolveGridText(translate(), message), history.noticeIsError.value ? 'error' : 'info');
    history.clearNotice();
  });
}
