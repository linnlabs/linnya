import { alignMarkdownBlocks } from './alignMarkdownBlocks';
import { reindentMarkdownListItem } from '../../../shared/functions/markdownListLayout';
import type { FlattenedMarkdownBlock } from '../../../shared';
import type {
  MarkdownBlockWriteCandidate,
  MarkdownBlockWriteStep,
} from '../definitions/markdownBlockWritePlan';

// 父项从 9. 改成 10. 会给子项多投影一列。对齐和判定变化都只比较自身层级与带标记的正文。
// 间隔仍在对齐后按位置比较，避免同文项只改空行时错配身份。
function comparisonKey(text: string, level: number | undefined): string {
  return level === undefined ? `:${text}` : `${level}:${reindentMarkdownListItem(text, '')}`;
}

function blockKey(block: FlattenedMarkdownBlock): string {
  return comparisonKey(block.text, block.listItem?.level);
}

function planExistingBlock(
  candidate: MarkdownBlockWriteCandidate,
  markdown: string,
  comparisonText: string,
  targetIndex: number,
  separator: 'tight' | 'loose' | null,
): MarkdownBlockWriteStep {
  const matches = (block: FlattenedMarkdownBlock) =>
    comparisonText === blockKey(block) && separator === (block.listSeparatorBefore ?? null);
  // 必须先比可见稿。旧提议规范化后可能恰好与基线同文，原样写回不能顺手撤销它。
  if (candidate.pendingOperation !== 'delete' && matches(candidate.current)) {
    return { kind: 'retain', candidate, markdown, targetIndex };
  }
  // 已有块恢复基线时，清除提议；新增占位块直到正式接受前都保持 insert 身份。
  if (candidate.pendingOperation !== 'insert' && matches(candidate.block)) {
    return candidate.pendingOperation
      ? { kind: 'cancel', candidate }
      : { kind: 'retain', candidate, markdown, targetIndex };
  }
  return { kind: 'update', candidate, markdown, targetIndex };
}

export function planMarkdownBlockWrites(input: {
  readonly candidates: readonly MarkdownBlockWriteCandidate[];
  readonly markdown: readonly string[];
  readonly comparison: readonly string[];
  readonly listSeparators: readonly ('tight' | 'loose' | null)[];
  readonly listLevels: readonly (number | undefined)[];
  /** 目标块下标到候选块下标，由批注编号确认。 */
  readonly identified: ReadonlyMap<number, number>;
}): MarkdownBlockWriteStep[] {
  const { candidates, markdown } = input;
  const comparison = input.comparison.map((text, index) => comparisonKey(text, input.listLevels[index]));
  const matches = alignMarkdownBlocks(candidates.map(candidate => blockKey(candidate.current)), comparison, input.identified);
  const result: MarkdownBlockWriteStep[] = [];
  let source = 0;
  let target = 0;

  for (const match of [...matches, { source: candidates.length, target: markdown.length }]) {
    while (source < match.source && target < match.target) {
      const candidate = candidates[source++];
      const text = markdown[target];
      const normalized = comparison[target++];
      if (!candidate || text === undefined || normalized === undefined) throw new Error('Invalid Markdown write plan');
      result.push(planExistingBlock(candidate, text, normalized, target - 1, input.listSeparators[target - 1]));
    }
    while (source < match.source) {
      const candidate = candidates[source++];
      if (candidate && candidate.pendingOperation !== 'delete') result.push({ kind: 'delete', candidate });
    }
    while (target < match.target) {
      const text = markdown[target++];
      if (text !== undefined) result.push({ kind: 'insert', markdown: text, targetIndex: target - 1 });
    }
    const candidate = candidates[match.source];
    const text = markdown[match.target];
    const normalized = comparison[match.target];
    if (candidate && text !== undefined && normalized !== undefined) {
      result.push(planExistingBlock(candidate, text, normalized, match.target, input.listSeparators[match.target]));
    }
    source = match.source + 1;
    target = match.target + 1;
  }
  return result;
}
