import { hideWorkspaceNotification, showWorkspaceNotification } from '@plugin/renderer/workspaceRuntime';
import { computed, getCurrentScope, watch } from 'vue';
import { formatGridMessage, resolveGridText, type GridTranslateFn } from '../definitions/gridMessages';
import type { useGridGeneration } from './useGridGeneration';
import type { useGridRuntime } from './useGridRuntime';
import type { useGridTasks } from './useGridTasks';

/** 表格和看板的任务结果交给宿主，详情页的意见表单仍显示就地错误。 */
export function useTaskNotifications(tasks: ReturnType<typeof useGridTasks>) {
  watch(tasks.taskNotice, notice => {
    if (notice && !tasks.pendingReturn.value) showWorkspaceNotification(notice.text, notice.isError ? 'error' : 'info');
  });
}

export function useGridNotifications(
  grid: ReturnType<typeof useGridRuntime>,
  containerId: () => string,
  translate: () => GridTranslateFn,
  generation: ReturnType<typeof useGridGeneration>,
) {
  const { selectionState, getCellIssue, imageUploadNotice, statistics, rowSelection, structureOps,
    copyController, pasteAndFill, clearImageUploadNotice, columnMenu } = grid;

  // 每个来源独立交付，避免后来的操作覆盖尚未呈现的失败，或关闭一条时清掉别的提示。
  watch(copyController.state, state => {
    if (state.errorMessage) showWorkspaceNotification(resolveGridText(translate(), state.errorMessage), 'error');
  });
  watch(imageUploadNotice, message => {
    if (!message) return;
    showWorkspaceNotification(resolveGridText(translate(), message), 'error');
    clearImageUploadNotice();
  });
  watch(statistics.notice, message => {
    if (!message) return;
    showWorkspaceNotification(resolveGridText(translate(), message), 'error');
    statistics.clearNotice();
  });
  watch(rowSelection.noticeMessage, message => {
    if (!message) return;
    showWorkspaceNotification(resolveGridText(translate(), message), 'info');
    rowSelection.clearNotice();
  });
  watch(structureOps.noticeMessage, message => {
    if (!message) return;
    showWorkspaceNotification(resolveGridText(translate(), message), structureOps.noticeIsError.value ? 'error' : 'info');
    structureOps.clearNotice();
  });
  watch(columnMenu.notice, notice => {
    if (notice) showWorkspaceNotification(notice.text, notice.isError ? 'error' : 'info');
  });
  watch(generation.notice, notices => {
    if (notices.length === 0) return;
    // 同时结束的多列各自送出，不能后一条覆盖前一条。
    for (const text of notices) showWorkspaceNotification(text, 'info');
    generation.clearNotice();
  });

  // 粘贴和填充共用一份问题格列表。切换活动格只更新这一条，清除、写入成功或退出网格后撤回。
  const scope = getCurrentScope();
  const issueText = computed(() => {
    const summary = pasteAndFill.state.value.summaryMessage;
    const active = selectionState.value.active;
    const detail = active && getCellIssue(active.rowIndex, active.rowId, active.columnId)?.message;
    const text = summary ? resolveGridText(translate(), summary) : '';
    const reason = detail ? resolveGridText(translate(), detail) : '';
    return text && reason && !text.includes(reason) ? `${text} · ${reason}` : text || reason;
  });
  // 同一批次切换问题格时，保留宿主队列中的位置和焦点，只更新说明。
  const issueKey = computed(() => issueText.value ? `base:batch:${containerId()}` : null);
  watch(issueKey, (key, _, cleanup) => {
    if (key) cleanup(() => hideWorkspaceNotification(key));
  });
  watch([pasteAndFill.state, issueText], ([state, message]) => {
    const recoveryKey = issueKey.value;
    if (!recoveryKey) return;
    showWorkspaceNotification(message, 'error', {
      recoveryKey,
      action: {
        label: formatGridMessage(translate(), 'base.grid.action.clearIssues'),
        onClick() {
          if (scope?.active && pasteAndFill.state.value === state) pasteAndFill.clearIssues();
        },
      },
    });
  });
}
