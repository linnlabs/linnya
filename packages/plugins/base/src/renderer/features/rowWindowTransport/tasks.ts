import {
  invokeRendererPluginIpc,
  invokeRendererPluginClaimRevocation,
} from '@plugin/renderer/pluginIpcClient';
import { getWorkspaceNavigationPort } from '@plugin/renderer/workspaceNavigation';
import type { BaseCellWrite, BaseRowWindow } from '../../../shared/definitions/rowWindow';
import type {
  BaseClaimEndOptions,
  BaseGridTaskRowState,
  BaseGridTaskPort,
} from '../../../shared/definitions/tasks';
import { claimEndNotice } from '../../../shared/features/tasks/claimEndNotice';
import { taskInvoke, taskNotesReply, taskReply } from '../../../shared/features/tasks/messages';
import { basePluginMeta } from '../../../shared/manifest/basePlugin';

export function createTaskPort(maxRows: number, target?: { projectId: string; statusId: string }) {
  // 网格会复制行并合并后到的列。协作状态按行身份和版本读取，与单元格缓存共用容量上限。
  const states = new Map<string, { version: number; task: BaseGridTaskRowState }>();
  function accept(page: BaseRowWindow) {
    for (const row of page.rows) {
      if (!row.task || (states.get(row.rowId)?.version ?? -1) > row.version) continue;
      states.delete(row.rowId);
      states.set(row.rowId, { version: row.version, task: row.task });
    }
    while (states.size > maxRows) {
      const oldest = states.keys().next();
      if (oldest.done) break;
      states.delete(oldest.value);
    }
    return page;
  }
  const pending = new Map<string, string>();
  const port: BaseGridTaskPort = {
    getRowState(row) {
      const saved = states.get(row.rowId);
      return row.task ?? (saved?.version === row.version ? saved.task : null);
    },
    async readNotes(table, rowId) {
      const reply = await invokeRendererPluginIpc<unknown>(basePluginMeta.id, taskInvoke, {
        action: 'notes',
        table,
        rowId,
      });
      if (!reply.success) throw new Error(reply.userMessage?.fallback ?? reply.error);
      const result = taskNotesReply.parse(reply.data);
      if (!result.ok) throw new Error(result.message);
      return result.result;
    },
    async executeAction({ containerId: table, rowId, version: revision, action, note, stopActiveRun }) {
      const intent = JSON.stringify([table, rowId, revision, action, note, stopActiveRun]);
      const key = pending.get(intent) ?? crypto.randomUUID();
      pending.set(intent, key);
      const endsClaim = (action === 'reclaim' || action === 'cancel') && target;
      // Host 要求授权目标与后端提交带同一份结束选项，所以文案只在这里拼一次，两边都转交它。
      const claimEnd: BaseClaimEndOptions | undefined = endsClaim
        ? { notice: claimEndNotice(rowId, { kind: action }), stopActiveRun: stopActiveRun ?? false }
        : undefined;
      const payload = {
        table,
        rowId,
        revision,
        action,
        key,
        ...(note ? { note } : {}),
        ...(claimEnd ? { claimEnd } : {}),
      };
      const reply =
        endsClaim && claimEnd
          ? await invokeRendererPluginClaimRevocation<unknown>(
              basePluginMeta.id,
              taskInvoke,
              { projectId: target.projectId, id: rowId, expectedRevision: revision, ...claimEnd },
              payload
            )
          : await invokeRendererPluginIpc<unknown>(basePluginMeta.id, taskInvoke, payload);
      if (!reply.success) {
        // 送达未知时同一次点击的重试必须携带原键，后端可重放已提交回执。
        if (reply.failureKind !== 'delivery_unknown') pending.delete(intent);
        throw new Error(reply.userMessage?.fallback ?? reply.error);
      }
      const result = taskReply.parse(reply.data);
      pending.delete(intent);
      return result.ok ? { ok: true, version: result.result.version } : result;
    },
    // 领取对话属于表所在项目，宿主按项目范围打开；没有任务表目标时不知道项目，不提供。
    ...(target
      ? {
          openConversation: async (conversationId: string) => {
            await getWorkspaceNavigationPort().openConversation({
              conversationId,
              scope: { kind: 'project', projectId: target.projectId },
            });
          },
        }
      : {}),
  };
  function revocationProject(request: BaseCellWrite) {
    if (target?.statusId !== request.columnId) return;
    const row = states.get(request.rowId);
    // 无领取者的普通状态编辑也用于拖动。只有同一版本的投影才能排除结束领取的可能。
    if (row?.version === request.expectedVersion && row.task.claimantLabel === null) return;
    return target.projectId;
  }
  /** 同一版本的投影显示有对话领着这一行时返回领取者名，用于人直接改状态前的确认。 */
  function claimantAt(rowId: string, version: number) {
    const row = states.get(rowId);
    return row?.version === version ? (row.task.claimantLabel ?? undefined) : undefined;
  }
  function reviewsDocument(id: string) {
    for (const { task } of states.values()) {
      if (task.reviewOutputs?.documentIds.includes(id)) return true;
    }
    return false;
  }
  return { port, accept, revocationProject, claimantAt, reviewsDocument };
}
