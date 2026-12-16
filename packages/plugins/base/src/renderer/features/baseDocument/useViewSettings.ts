import { hideWorkspaceNotification, showWorkspaceNotification } from '@plugin/renderer/workspaceRuntime';
import { shallowRef } from 'vue';
import { errorToString } from '@linnya/foundation';
import type { BaseFilter, BaseView } from '../../../shared/definitions/view';
import { saveViewSettings } from '../rowWindowTransport';
import type { ViewSettings } from '../../../shared/features/baseDocument/layout';

// 工具条只提交自己编辑的条件。子组原样往返，根上的相对日期留到显式提交该字段时再替换。
export function withSavedRelativeDates(
  saved: BaseView['filter'] | undefined,
  next: BaseFilter
): BaseFilter {
  if (
    next.relativeDates !== undefined ||
    !saved ||
    !('relativeDates' in saved) ||
    !saved.relativeDates?.length
  )
    return next;
  return { ...next, relativeDates: saved.relativeDates };
}

export function useViewSettings(refresh: (id: string, revision: number) => Promise<void>) {
  const filterDraft = shallowRef<{
    containerId: string;
    viewId: string | null;
    filter: BaseView['filter'];
  } | null>(null);
  let pending = Promise.resolve();
  let last: { containerId: string; initial: number; revision: number; viewId: string } | undefined;
  function save(containerId: string, viewId: string | null, revision: number, patch: ViewSettings) {
    // 只有筛选草稿、查找词在提交失败后仍留在界面上；行高和折叠等由已提交的布局回显。
    const draftField = patch.filter ? 'filter' : patch.findText !== undefined ? 'findText' : undefined;
    const recoveryKey = draftField && `base:settings:${JSON.stringify([containerId, viewId, draftField])}`;
    const draft = patch.filter ? { containerId, viewId, filter: patch.filter } : null;
    if (draft) filterDraft.value = draft;
    // 同一次连续输入可接续本页刚提交的版本。其他页面的并发改动仍由后端拒绝。
    pending = pending
      .then(async () => {
        const chained =
          last?.containerId === containerId &&
          last.initial <= revision &&
          revision <= last.revision &&
          (viewId === last.viewId || viewId === null)
            ? last
            : undefined;
        const reply = await saveViewSettings({
          containerId,
          viewId: chained?.viewId ?? viewId,
          expectedLayoutRevision: chained?.revision ?? revision,
          patch,
        });
        if (!reply.ok) throw new Error(reply.message);
        last = {
          containerId,
          viewId: reply.result.viewId,
          initial: chained?.initial ?? revision,
          revision: reply.result.revision,
        };
        await refresh(containerId, reply.result.revision);
        if (draft && filterDraft.value === draft) filterDraft.value = null;
        if (recoveryKey) hideWorkspaceNotification(recoveryKey);
      })
      .catch(error => {
        last = undefined;
        showWorkspaceNotification(errorToString(error), 'error', { recoveryKey });
      });
  }
  return { save, filterDraft };
}
