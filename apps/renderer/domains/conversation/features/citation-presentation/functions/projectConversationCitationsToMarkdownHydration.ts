import type { ConversationCitation } from '@app/schemas';
import { parseMarkdownCitationTokens } from '@linnya/citation-domain/markdown-reference';
import type { CitationHydrationData } from '@/shared/utils/citationHydration';

export interface AnswerMarkdownCitationSource {
  readonly content: string;
  readonly turnId?: string;
}

export interface ConversationCitationHydrationStats {
  total: number;
  hydrated: number;
  missing: Array<{ turnId: string; ref: string }>;
}

export interface CollectAnswerMarkdownCitationHydrationParams {
  readonly sources: readonly AnswerMarkdownCitationSource[];
  readonly findCitationByRef: (turnId: string, ref: string) => ConversationCitation | null;
}

export interface CollectAnswerMarkdownCitationHydrationResult {
  readonly citationHydration: Record<string, CitationHydrationData>;
  readonly stats: ConversationCitationHydrationStats;
}

/**
 * 将 Conversation 已接纳的完整引用快照映射为 Markdown 导入通用的 CitationHydrationData。
 * 直接保留 Web 全部作者/刊名/日期与 Knowledge 的 kbId/docId/blockId，不经由 DOM 文本回推。
 */
export function projectConversationCitationToHydrationData(
  citation: ConversationCitation,
): CitationHydrationData {
  if (citation.sourceType === 'web') {
    return {
      sourceType: 'web',
      url: citation.url,
      title: citation.docTitle,
      snippet: citation.snippet,
      ...(citation.publishedAt ? { date: citation.publishedAt } : {}),
      ...(citation.authors && citation.authors.length > 0
        ? { authors: [...citation.authors] }
        : {}),
      ...(citation.containerTitle ? { containerTitle: citation.containerTitle } : {}),
    };
  }
  return {
    sourceType: 'knowledge_base',
    docId: citation.docId,
    blockId: citation.blockId,
    title: citation.docTitle,
    snippet: citation.snippet,
    ...(citation.kbId ? { kbId: citation.kbId } : {}),
  };
}

/**
 * 从回答源 Markdown 中解析正式 `[@ref]` 引用并收集完整来源快照。
 * 复用 Citation domain 词法扫描，自动跳过代码块、行内代码、HTML 注释与链接目标。
 */
export function collectAnswerMarkdownCitationHydration(
  params: CollectAnswerMarkdownCitationHydrationParams,
): CollectAnswerMarkdownCitationHydrationResult {
  const citationHydration: Record<string, CitationHydrationData> = {};
  const stats: ConversationCitationHydrationStats = {
    total: 0,
    hydrated: 0,
    missing: [],
  };

  for (const source of params.sources) {
    if (!source.content.includes('@')) continue;
    const tokens = parseMarkdownCitationTokens(source.content);
    for (const token of tokens) {
      for (const ref of token.refs) {
        stats.total += 1;
        const turnId = source.turnId ?? '';
        const citation = turnId ? params.findCitationByRef(turnId, ref) : null;
        if (!citation) {
          stats.missing.push({ turnId, ref });
          continue;
        }
        citationHydration[ref] = projectConversationCitationToHydrationData(citation);
        stats.hydrated += 1;
      }
    }
  }

  return { citationHydration, stats };
}
