import type {
  MarkdownBlockWriteCandidate,
  MarkdownBlockWriteStep,
} from '../definitions/markdownBlockWritePlan';

/**
 * 找出写入前或写入后处于待确认删除的块。
 *
 * 写入前已待删的块也要算上：即使本次把它写回或换成新内容，Agent 读到的当前稿里也没有它的批注。
 * 撤掉尚未接受的新增块不算：占位块当场移除，没有可以拒绝的删除提议。
 */
export function collectPendingDeletionBlockIds(
  candidates: readonly MarkdownBlockWriteCandidate[],
  steps: readonly MarkdownBlockWriteStep[],
): ReadonlySet<string> {
  const blockIds = new Set<string>();
  for (const { block, pendingOperation } of candidates) {
    if (pendingOperation === 'delete') blockIds.add(block.blockId);
  }
  for (const step of steps) {
    if (step.kind === 'delete' && step.candidate.pendingOperation !== 'insert') {
      blockIds.add(step.candidate.block.blockId);
    }
  }
  return blockIds;
}
