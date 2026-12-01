import DiffMatchPatch from 'diff-match-patch';

export interface PresentationSourceDiff {
  /** 标准 unified diff；两版相同时为空串。 */
  readonly unified: string;
  readonly addedLines: number;
  readonly removedLines: number;
  readonly hunkCount: number;
}

interface DiffLine {
  readonly kind: ' ' | '+' | '-';
  readonly text: string;
}

// 只给人和 Agent 看，不写回历史，不与保存抢时间，所以用库默认的 1 秒预算换更精确的行对齐；
// 存储用的补丁编码在 presentationSourceRevisionCodec 里，那边为了不卡编辑压到了 10 ms。
const diffMatchPatch = new DiffMatchPatch();

/** 两版 deck.js 的行级 diff。按行比较，不做字符级合并，输出能直接交给 patch / git apply 之类的工具阅读。 */
export function diffPresentationSources(input: {
  readonly before: string;
  readonly after: string;
  readonly beforeLabel: string;
  readonly afterLabel: string;
  readonly contextLines: number;
}): PresentationSourceDiff {
  const lines = diffLines(input.before, input.after);
  const changed = lines.flatMap((line, index) => (line.kind === ' ' ? [] : [index]));
  if (changed.length === 0) return { unified: '', addedLines: 0, removedLines: 0, hunkCount: 0 };

  const hunks = groupHunks(changed, lines.length, input.contextLines);
  const output = [`--- ${input.beforeLabel}`, `+++ ${input.afterLabel}`];
  // 每行在两版里的行号（从 1 起）；hunk 头要用到起点行号。
  const oldNumber: number[] = [];
  const newNumber: number[] = [];
  let oldLine = 1;
  let newLine = 1;
  for (const line of lines) {
    oldNumber.push(oldLine);
    newNumber.push(newLine);
    if (line.kind !== '+') oldLine++;
    if (line.kind !== '-') newLine++;
  }
  for (const [start, end] of hunks) {
    const body = lines.slice(start, end + 1);
    const oldCount = body.filter(line => line.kind !== '+').length;
    const newCount = body.filter(line => line.kind !== '-').length;
    // unified diff 约定：某侧行数为 0 时起点写成前一行。
    const oldStart = oldCount === 0 ? oldNumber[start] - 1 : oldNumber[start];
    const newStart = newCount === 0 ? newNumber[start] - 1 : newNumber[start];
    output.push(`@@ -${oldStart},${oldCount} +${newStart},${newCount} @@`);
    for (const line of body) output.push(`${line.kind}${line.text}`);
  }
  return {
    unified: `${output.join('\n')}\n`,
    addedLines: lines.filter(line => line.kind === '+').length,
    removedLines: lines.filter(line => line.kind === '-').length,
    hunkCount: hunks.length,
  };
}

function diffLines(before: string, after: string): DiffLine[] {
  const encoded = diffMatchPatch.diff_linesToChars_(before, after);
  const diffs = diffMatchPatch.diff_main(encoded.chars1, encoded.chars2, false);
  diffMatchPatch.diff_charsToLines_(diffs, encoded.lineArray);
  const lines: DiffLine[] = [];
  for (const [operation, text] of diffs) {
    const kind = operation === DiffMatchPatch.DIFF_INSERT ? '+' : operation === DiffMatchPatch.DIFF_DELETE ? '-' : ' ';
    const parts = text.split('\n');
    // 以换行结尾的片段 split 后最后一项是空串，不是一行。
    if (parts[parts.length - 1] === '') parts.pop();
    for (const part of parts) lines.push({ kind, text: part });
  }
  return lines;
}

/** 相邻改动之间未改的行不超过两倍上下文时合成同一个 hunk，与 diff -u 的分组一致。 */
function groupHunks(changed: readonly number[], lineCount: number, context: number): [number, number][] {
  const hunks: [number, number][] = [];
  for (const index of changed) {
    const start = Math.max(0, index - context);
    const end = Math.min(lineCount - 1, index + context);
    const last = hunks[hunks.length - 1];
    if (last && start <= last[1] + 1) last[1] = end;
    else hunks.push([start, end]);
  }
  return hunks;
}
