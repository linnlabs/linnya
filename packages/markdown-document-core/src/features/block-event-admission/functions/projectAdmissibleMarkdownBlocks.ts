import {
  admitMarkdownChartFenceBody,
  isMarkdownChartFenceLanguage,
  isMarkdownEmptyBlockAnnotationAnchorComment,
  parseMarkdownAnnotationComment,
} from '@app/schemas';
import type { MarkdownBlockEvent } from '../definitions/markdownBlockEvent';

function isAdmissibleComment(comment: string): boolean {
  if (isMarkdownEmptyBlockAnnotationAnchorComment(comment)) return true;
  try {
    parseMarkdownAnnotationComment(comment);
    return true;
  } catch {
    // 合同只用抛错表达“不是合格的批注”，这里要的正是这个判断。
    return false;
  }
}

/**
 * 严格转换只会因为两种块拒绝整份正文：规格不合格的图表围栏，和不能成为批注的 HTML 注释
 * （空注释、没写完、未知的 Linnya 标记）。把它们按原文留成普通代码块，其余块不受影响。
 * 图表不能沿用专属语言，保存规则只接受合格的图表使用它。
 */
export function projectAdmissibleMarkdownBlocks(
  events: readonly MarkdownBlockEvent[]
): MarkdownBlockEvent[] {
  return events.map(event => {
    const source = event.raw_content_fallback ?? '';
    if (event.block_type === 'CodeBlock' && isMarkdownChartFenceLanguage(event.language)) {
      return admitMarkdownChartFenceBody(source).ok ? event : { ...event, language: 'json' };
    }
    if (event.block_type === 'HtmlComment' && !isAdmissibleComment(source)) {
      return { block_type: 'CodeBlock', language: 'html', raw_content_fallback: source };
    }
    return event;
  });
}
