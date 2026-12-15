/** task next 没有候选时，从扫描中收集的事实。 */
export interface NoCandidateFacts {
  /** 待办里被挡住的行，按失败码计数，并留第一条的说明作例子（前置说明里已有标题和当前状态）。 */
  readonly blocked: ReadonlyMap<string, { readonly count: number; readonly example: string }>;
  readonly inProgress: number;
  readonly inReview: number;
}

const blockedLabels: Readonly<Record<string, string>> = {
  // 不是没活：这些行还在等人分诊，分完就能领。
  not_claimable: '还在等人分诊',
  prerequisites_incomplete: '前置未完成',
  assignee_mismatch: '指派给了别的执行者',
  output_busy: '产出正被别的任务使用',
  already_claimed: '已被领取',
};

/**
 * 说明为什么现在没有可领的任务，并明确告诉 Agent 结束本轮。
 * 用结构化原因区分暂时被占用和没有可领任务，避免无意义地轮询。
 * Linnya 没有“任务可领时通知对话”的机制，等待只会空耗，应由人推进后再叫它。
 */
export function describeNoCandidate({ blocked, inProgress, inReview }: NoCandidateFacts) {
  const parts = [...blocked].map(
    ([code, { count }]) => `${count} 条待办${blockedLabels[code] ?? code}`
  );
  if (inProgress) parts.push(`${inProgress} 条进行中`);
  if (inReview) parts.push(`${inReview} 条待审核`);
  const summary = parts.length ? parts.join('，') : '表里没有待办任务';
  return {
    task: null,
    reason: `当前没有你能领的任务：${summary}。不要轮询等待；结束本轮，把原因告诉用户，等人推进后再继续。`,
    blocked: Object.fromEntries(blocked),
    inProgress,
    inReview,
  };
}
