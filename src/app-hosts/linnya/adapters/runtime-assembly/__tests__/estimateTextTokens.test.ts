import { describe, expect, it } from 'vitest';
import { estimateTextTokens } from '../estimateTextTokens';

/** 参考数由 tiktoken 1.0.22 的 cl100k_base 在移除依赖前算出，产品与测试都不再加载它。 */
const REFERENCE = [
  {
    kind: '中文 Markdown',
    tokens: 151,
    text: '## 本周进展\n\n- **检索**：把索引拆成两段，冷启动从 3.2 秒降到 1.1 秒。\n- **表格**：列宽拖动时不再重排整页，但合并单元格还有闪烁。\n\n> 下一步先复现闪烁问题，再决定是否推迟到下个版本。\n\n剩余风险主要在导入旧文件：部分用户的文档里有自定义字体，缺字时会退回系统默认字体，排版可能变化。',
  },
  {
    kind: '英文说明',
    tokens: 55,
    text: 'The importer reads each worksheet once and keeps only the visible columns. If a cell contains a formula, the cached value is used unless the workbook was saved without calculation results. Large files are processed in batches, so progress can be reported and the operation can be cancelled between batches.',
  },
  {
    kind: 'TypeScript',
    tokens: 94,
    text: 'export async function loadHistory(conversationId: string, limit = 200): Promise<HistoryPage> {\n  const rows = await repository.listEvents({ conversationId, limit: limit + 1 });\n  const hasMore = rows.length > limit;\n  return {\n    events: rows.slice(0, limit).map(row => parseRuntimeEvent(row.payload)),\n    nextCursor: hasMore ? rows[limit - 1].sequence : null,\n  };\n}\n',
  },
  {
    kind: '工具结果 JSON',
    tokens: 67,
    text: '{"status":"success","data":{"path":"docs/report.md","total_lines":482,"truncated":false,"matches":[{"line":17,"text":"季度收入同比增长 12.4%"},{"line":203,"text":"See appendix B for the full table"}]},"elapsed_ms":38}',
  },
  {
    kind: '日文',
    tokens: 76,
    text: '会議の議事録を要約し、決定事項と担当者を一覧にしてください。未確定の項目は「要確認」と記載し、期限が決まっているものは日付も含めてください。',
  },
  {
    kind: '韩文',
    tokens: 70,
    text: '회의록을 요약하고 결정 사항과 담당자를 목록으로 정리해 주세요. 아직 확정되지 않은 항목은 확인 필요로 표시하고 마감일이 있으면 함께 적어 주세요.',
  },
] as const;

describe('estimateTextTokens', () => {
  it.each(REFERENCE)('$kind 与词表计数相差不超过一成', ({ text, tokens }) => {
    expect(Math.abs(estimateTextTokens(text) / tokens - 1)).toBeLessThan(0.1);
  });

  it('多种内容混在一起时偏差互相抵消，整段上下文的估算更稳', () => {
    const expected = REFERENCE.reduce((total, sample) => total + sample.tokens, 0);
    const mixed = estimateTextTokens(REFERENCE.map(sample => sample.text).join('\n'));
    expect(Math.abs(mixed / expected - 1)).toBeLessThan(0.03);
  });

  it('空文字不占用预算，非空文字至少算一个 token', () => {
    expect(estimateTextTokens('')).toBe(0);
    for (const text of ['a', ' ', '\n', '7', '。', '好', '😀']) expect(estimateTextTokens(text)).toBeGreaterThan(0);
  });
});
