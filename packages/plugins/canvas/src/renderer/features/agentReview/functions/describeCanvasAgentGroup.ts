import type { CanvasAgentGroup } from '@plugin/canvas/shared';
import { canvasLocale, canvasText } from '../../localization';

/** 审阅面板的组摘要：只列非零项，用完整词而不是 +/~/− 记号。 */
export function describeCanvasAgentGroupCounts(group: CanvasAgentGroup): string {
  const parts = [
    group.added.length
      ? canvasText('canvas.review.count.added', { count: group.added.length })
      : '',
    group.updated.length
      ? canvasText('canvas.review.count.updated', { count: group.updated.length })
      : '',
    group.deleted.length
      ? canvasText('canvas.review.count.deleted', { count: group.deleted.length })
      : '',
  ].filter(Boolean);
  return parts.length
    ? canvasText('canvas.review.count.suffix', {
        parts: parts.join(canvasText('canvas.list.comma')),
      })
    : canvasText('canvas.review.count.none');
}

/** 组标题用最后写入时间区分多组，同一天只显示时分。 */
export function describeCanvasAgentGroupTime(group: CanvasAgentGroup, now = Date.now()): string {
  const time = new Date(group.lastWriteAt || group.createdAt),
    today = new Date(now),
    locale = canvasLocale();
  const clock = time.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
  return time.toDateString() === today.toDateString()
    ? clock
    : canvasText('canvas.review.date', {
        date: time.toLocaleDateString(locale, { month: 'numeric', day: 'numeric' }),
        clock,
      });
}

/**
 * 外部命令行改的组标出执行者：报了名称显示“名称 · CLI”，没报显示入口名 Linnya CLI，与对话和项目概览同一写法。
 * 名称是调用方自报的，带上入口免得被当成 Linnya 自己的 Agent。Linnya 自己的 Agent 返回 null，沿用“Agent”。
 */
export function describeCanvasAgentGroupExecutor(group: CanvasAgentGroup): string | null {
  if (!group.executor) return null;
  return group.executor.name
    ? canvasText('canvas.review.executor.cliNamed', { name: group.executor.name })
    : canvasText('canvas.review.executor.cli');
}

/** 组列表一行的标题：执行者（或 Agent）加最后写入时间。 */
export function describeCanvasAgentGroupHeading(group: CanvasAgentGroup, now = Date.now()): string {
  const time = describeCanvasAgentGroupTime(group, now),
    executor = describeCanvasAgentGroupExecutor(group);
  return executor
    ? canvasText('canvas.review.groupTimeExternal', { executor, time })
    : canvasText('canvas.review.groupTime', { time });
}

/** 单组展开时的标题。 */
export function describeCanvasAgentGroupTitle(group: CanvasAgentGroup): string {
  const executor = describeCanvasAgentGroupExecutor(group);
  return executor
    ? canvasText('canvas.review.titleExternal', { executor })
    : canvasText('canvas.review.title');
}

/** 收起时底部一行的摘要：谁改的加改了几张。 */
export function describeCanvasAgentGroupSummary(group: CanvasAgentGroup): string {
  const counts = describeCanvasAgentGroupCounts(group),
    executor = describeCanvasAgentGroupExecutor(group);
  return executor
    ? canvasText('canvas.review.summaryExternal', { executor, counts })
    : canvasText('canvas.review.summary', { counts });
}

/**
 * 待确认批次的摘要。外部执行者发起的写明是谁要删或要整理：用户据此决定允不允许，
 * 名称是自报的，批准与否仍只由用户在画布里点。组没有待确认批次时返回 null。
 */
export function describeCanvasAgentApproval(group: CanvasAgentGroup): string | null {
  const approval = group.pendingApproval;
  if (!approval) return null;
  const count = approval.operationCount,
    executor = describeCanvasAgentGroupExecutor(group),
    deletion = approval.reason === 'delete_threshold';
  if (executor)
    return deletion
      ? canvasText('canvas.review.approvalDeleteExternal', { executor, count })
      : canvasText('canvas.review.approvalLargeExternal', { executor, count });
  return deletion
    ? canvasText('canvas.review.approvalDelete', { count })
    : canvasText('canvas.review.approvalLarge', { count });
}
