/** task next 没有候选时，从扫描中收集的事实。 */
export interface NoCandidateFacts {
  /** 待办里被挡住的行，按失败码计数，并留第一条的说明作例子（前置说明里已有标题和当前状态）。 */
  readonly blocked: ReadonlyMap<string, { readonly count: number; readonly example: string }>;
  readonly inProgress: number;
  readonly inReview: number;
}

const blockedLabels: Readonly<Record<string, string>> = {
  // 不是没活：这些行还在等人分诊，分完就能领。
  not_claimable: '待分诊',
  prerequisites_incomplete: '因前置任务未完成或不可用而暂不可领取',
  assignee_mismatch: '与当前执行者身份不符',
  output_busy: '因产出被其他任务占用而暂不可领取',
  already_claimed: '已被领取',
  source_column_locked: '因任务状态由自动录入维护而不可领取',
};

/**
 * 说明为什么现在没有可领的任务，并明确告诉 Agent 结束本轮。
 * 用结构化原因区分暂时被占用和没有可领任务，避免无意义地轮询。
 * Linnya 没有“任务可领时通知对话”的机制，等待只会空耗，应由人推进后再叫它。
 */
export function describeNoCandidate({ blocked, inProgress, inReview }: NoCandidateFacts) {
  const parts = [...blocked].map(
    ([code, { count }]) => `${count} 条${blockedLabels[code] ?? code}`
  );
  if (inProgress) parts.push(`${inProgress} 条进行中`);
  if (inReview) parts.push(`${inReview} 条待审核`);
  const summary = parts.length ? parts.join('，') : '本表暂无待办任务';
  return {
    task: null,
    reason: `当前暂无可领取的任务。${summary}。请结束本轮并向用户说明原因，无需轮询。`,
    blocked: Object.fromEntries(blocked),
    inProgress,
    inReview,
  };
}
