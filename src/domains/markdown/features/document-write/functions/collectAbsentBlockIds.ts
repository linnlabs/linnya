import type {
  MarkdownBlockWriteCandidate,
  MarkdownBlockWriteStep,
} from '../definitions/markdownBlockWritePlan';

/**
 * 找出写入前或写入后不在当前稿里的块：待确认删除的，和本次撤掉的未接受新增块。
 *
 * 写入前已待删的块也要算上：即使本次把它写回或换成新内容，Agent 读到的当前稿里也没有它的批注。
 */
export function collectAbsentBlockIds(
  candidates: readonly MarkdownBlockWriteCandidate[],
  steps: readonly MarkdownBlockWriteStep[],
): ReadonlySet<string> {
  return new Set([
    ...candidates.flatMap(({ block, pendingOperation }) => pendingOperation === 'delete' ? [block.blockId] : []),
    ...steps.flatMap(step => step.kind === 'delete' ? [step.candidate.block.blockId] : []),
  ]);
}
