export interface OutlineHeadingPosition {
  readonly id: string;
  readonly pos: number;
}

/**
 * 文档位置属于哪一节：位置之前最近的那个标题。位置在第一个标题之前时也算第一节，
 * 目录总有一项高亮，不会在文档开头的引言段落里全灭。
 */
export function findOutlineHeadingAt(headings: readonly OutlineHeadingPosition[], position: number): string | null {
  if (!headings.length) return null;
  const sorted = [...headings].sort((a, b) => a.pos - b.pos);
  const nextIndex = sorted.findIndex(heading => heading.pos > position);
  if (nextIndex === -1) return sorted[sorted.length - 1].id;
  return sorted[Math.max(0, nextIndex - 1)].id;
}
