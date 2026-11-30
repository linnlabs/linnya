// 中文说明：Knowledge 工具的历史名称由插件维护（packages/plugins/knowledge/README.md），这里只用来解码已落盘事件。
// 这是 Core 对具体插件文件的依赖，记在 .baseline/host-plugin-id-references.txt；直接引用，插件 ID 门禁才看得见。
import knowledgeCitationHistory from '../../../../../../packages/plugins/knowledge/citation-history.json';
import {
  ConversationCitationSchema,
  EvidenceResolveToolOutputSchema,
  HistoricalWebResourceReadResultSchema,
  HistoricalWorkspaceReadFileEventResultSchema,
  KnowledgeBaseResourceReadAdmissionResultSchema,
  KnowledgeReadResultSchema,
  KnowledgeSearchCitationSchema,
  KnowledgeSearchResultSchema,
  ResearchRunWriterReplayResultSchema,
  WebReadResultSchema,
  WebSearchResultSchema,
  WorkspaceReadFileEventResultSchema,
  type SearchResultCitation,
  type ConversationCitation,
} from '@app/schemas';
import type { PluginCoreAgentTool } from '@app/schemas/plugins/manifest';

import type { AdmittedConversationCitations } from '../definitions/admittedConversationCitation';
import { isRecord } from '@linnya/foundation';

function toAdmission(
  citations: readonly ConversationCitation[],
): AdmittedConversationCitations | null {
  if (citations.length === 0) return null;
  return { citations: ConversationCitationSchema.array().parse(citations) };
}

/** 只在 producer 边界转换一次，后续链路不再消费搜索卡片的缩略字段。 */
function admitSearchCitations(
  citations: readonly SearchResultCitation[],
): AdmittedConversationCitations | null {
  return toAdmission(citations.map(citation => {
    if (citation.sourceType === 'knowledge_base') return citation;
    const { author, siteName, ...source } = citation;
    return {
      ...source,
      ...(author ? { authors: [author] } : {}),
      ...(siteName ? { containerTitle: siteName } : {}),
    };
  }));
}

function admitKnowledgeSearchResult(result: unknown): AdmittedConversationCitations | null {
  return admitSearchCitations(
    KnowledgeSearchResultSchema.parse(result).data.citations.citations,
  );
}

function admitResourceReadResult(result: unknown): AdmittedConversationCitations | null {
  if (!isRecord(result) || !isRecord(result.data)) return null;

  if (result.data.source === 'knowledge_base') {
    const parsed = KnowledgeBaseResourceReadAdmissionResultSchema.parse(result);
    return 'citations' in parsed.data
      ? admitSearchCitations(KnowledgeSearchCitationSchema.array().parse(parsed.data.citations.citations))
      : null;
  }
  if (result.data.source === 'web') {
    return admitSearchCitations(
      HistoricalWebResourceReadResultSchema.parse(result).data.citations.citations,
    );
  }
  if (!('citations' in result.data)) return null;
  throw new Error(
    `Unsupported citation-bearing resource_read source: ${String(result.data.source)}`,
  );
}

function admitReadFileResult(result: unknown): AdmittedConversationCitations | null {
  const live = WorkspaceReadFileEventResultSchema.safeParse(result);
  const parsed = live.success
    ? live.data
    : HistoricalWorkspaceReadFileEventResultSchema.parse(result);
  if (!('citations' in parsed.data) || !parsed.data.citations) return null;

  return toAdmission(parsed.data.citations.citations);
}

/** 旧事件只有工具名。已发布的名称保留原结果格式；读取这份历史合同不会授予调用资格。 */
function historicalToolCitationFormat(toolName: string): PluginCoreAgentTool['citationFormat'] {
  if (knowledgeCitationHistory['knowledge-search'].includes(toolName)) return 'knowledge-search';
  if (knowledgeCitationHistory['knowledge-read'].includes(toolName)) return 'knowledge-read';
  return undefined;
}

function admitToolResult(
  toolName: string,
  result: unknown,
): AdmittedConversationCitations | null {
  // 使用原事件的格式；安装状态和新发行的授权清单都不能改变已持久化的来源。
  switch (historicalToolCitationFormat(toolName)) {
    case 'knowledge-search': return admitKnowledgeSearchResult(result);
    case 'knowledge-read': return admitSearchCitations(KnowledgeReadResultSchema.parse(result).data.citations.citations);
  }
  switch (toolName) {
    case 'resource_read':
      return admitResourceReadResult(result);
    case 'evidence_resolve': {
      // 已退役工具，只为旧会话回放接纳引用。
      const parsed = EvidenceResolveToolOutputSchema.parse(result);
      return parsed.data.mode === 'resolve_refs'
        ? admitSearchCitations(parsed.data.citations?.citations ?? [])
        : null;
    }
    case 'research_run_writer':
      return admitSearchCitations(
        ResearchRunWriterReplayResultSchema.parse(result).data.citations?.citations ?? [],
      );
    case 'search_web':
    case 'web_search':
      return admitSearchCitations(WebSearchResultSchema.parse(result).data.citations.citations);
    case 'web_read':
      return admitSearchCitations(WebReadResultSchema.parse(result).data.citations.citations);
    case 'read_file':
      return admitReadFileResult(result);
    default:
      return null;
  }
}

function withAdmissionContext(
  toolName: string,
  admit: () => AdmittedConversationCitations | null,
): AdmittedConversationCitations | null {
  try {
    return admit();
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(`[CitationAdmission] tool_name=${toolName} 的结果不符合正式合同: ${detail}`);
  }
}

export function admitCitationsFromConversationToolOutput(params: {
  readonly toolName: string;
  readonly status: 'loading' | 'success' | 'error';
  readonly result?: unknown;
}): AdmittedConversationCitations | null {
  if (params.status !== 'success') return null;
  return withAdmissionContext(
    params.toolName,
    () => admitToolResult(params.toolName, params.result),
  );
}

export function admitCitationsFromConversationSubrunOutput(params: {
  readonly toolName: string;
  readonly status: 'loading' | 'success' | 'error';
  readonly output?: unknown;
}): AdmittedConversationCitations | null {
  if (params.status !== 'success') return null;
  return withAdmissionContext(
    params.toolName,
    () => admitToolResult(params.toolName, params.output),
  );
}
