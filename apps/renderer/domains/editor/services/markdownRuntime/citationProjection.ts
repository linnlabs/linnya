import { parseMarkdownCitationTokens } from '@linnya/citation-domain/markdown-reference'
import type { CitationHydrationData } from '@/shared/utils/citationHydration'
import type { CitationInlineMeta } from '../../features/Revision/protocol/revisionTextSpanTypes'
import { projectionFromFragments } from './inlineProjection'
import type {
  MarkLike,
  MarkdownInlineFragment,
  MarkdownInlineProjection,
} from './types'

export interface MarkdownCitationProjectionOptions {
  /** 生成每个 citationNode 出现位置的实例 ID；省略时使用随机 UUID。 */
  readonly generateCitationId?: () => string
}

function marksEqual(left: readonly MarkLike[], right: readonly MarkLike[]): boolean {
  return JSON.stringify(left) === JSON.stringify(right)
}

/**
 * parser-wasm 会把 `[`、`@ref`、`]` 拆成多个相邻文本片段；
 * 引用语法依赖连续文本，水合前必须先在相同 marks 边界内合并相邻文本片段，
 * 避免拆开的方括号漏掉合法引用。
 */
function mergeAdjacentTextFragments(
  fragments: readonly MarkdownInlineFragment[]
): MarkdownInlineFragment[] {
  const merged: MarkdownInlineFragment[] = []
  for (const fragment of fragments) {
    const previous = merged[merged.length - 1]
    if (
      previous?.type === 'text' &&
      fragment.type === 'text' &&
      marksEqual(previous.marks, fragment.marks)
    ) {
      previous.text += fragment.text
      continue
    }
    merged.push(fragment.type === 'text' ? { ...fragment, marks: [...fragment.marks] } : fragment)
  }
  return merged
}

function toCitationInlineMeta(data: CitationHydrationData, ref: string): CitationInlineMeta {
  const sourceType =
    data.sourceType === 'web' || data.sourceType === 'manual' ? data.sourceType : 'knowledge_base'
  const sourceId =
    sourceType === 'web'
      ? data.url
      : sourceType === 'manual'
        ? (data.docId ?? data.url)
        : data.docId
  if (!sourceId) {
    throw new Error(`Citation [@${ref}] 缺少稳定 sourceId。`)
  }
  return {
    ref,
    sourceType,
    sourceId,
    title: data.title,
    snippet: data.snippet,
    ...(data.kbId ? { kbId: data.kbId } : {}),
    ...(data.blockId ? { blockId: data.blockId } : {}),
    ...(data.url ? { url: data.url } : {}),
    ...(data.date ? { date: data.date } : {}),
    ...(data.authors && data.authors.length > 0 ? { authors: [...data.authors] } : {}),
    ...(data.containerTitle ? { containerTitle: data.containerTitle } : {}),
  }
}

function buildCitationNodeAttrs(
  citation: CitationInlineMeta,
  generateCitationId: () => string
): Record<string, unknown> {
  return {
    citationId: generateCitationId(),
    ref: citation.ref,
    sourceType: citation.sourceType ?? 'knowledge_base',
    sourceId: citation.sourceId,
    kbId: citation.kbId ?? null,
    blockId: citation.blockId ?? null,
    title: citation.title,
    snippet: citation.snippet,
    snippets: null,
    authors: citation.authors ?? null,
    date: citation.date ?? null,
    url: citation.url ?? null,
    containerTitle: citation.containerTitle ?? null,
  }
}

function hydrateTextFragment(
  fragment: Extract<MarkdownInlineFragment, { type: 'text' }>,
  hydration: Readonly<Record<string, CitationHydrationData>>,
  generateCitationId: () => string
): MarkdownInlineFragment[] {
  // 行内代码中的 [@ref] 是字面示例，不能水合为引用节点。
  if (fragment.marks.some(mark => mark.type === 'code')) {
    return [fragment]
  }
  const tokens = parseMarkdownCitationTokens(fragment.text)
  if (tokens.length === 0) {
    return [fragment]
  }

  const result: MarkdownInlineFragment[] = []
  let cursor = 0
  for (const token of tokens) {
    if (token.start > cursor) {
      result.push({ ...fragment, text: fragment.text.slice(cursor, token.start) })
    }
    for (const ref of token.refs) {
      const portableText = `[@${ref}]`
      const data = hydration[ref]
      if (!data) {
        result.push({ ...fragment, text: portableText })
        continue
      }
      const citation = toCitationInlineMeta(data, ref)
      result.push({
        type: 'citationNode',
        attrs: buildCitationNodeAttrs(citation, generateCitationId),
        citation,
        marks: fragment.marks.map(mark => ({
          type: mark.type,
          ...(mark.attrs ? { attrs: { ...mark.attrs } } : {}),
        })),
        textRepresentation: portableText,
      })
    }
    cursor = token.end
  }
  if (cursor < fragment.text.length) {
    result.push({ ...fragment, text: fragment.text.slice(cursor) })
  }
  return result.length > 0 ? result : [fragment]
}

/**
 * 将已解析的 Markdown 行内投影中的 canonical `[@ref]` 水合为正式 `citationNode` 片段。
 * 统一复用 Citation domain 的解析规则，供文档导入、对话另存等源 Markdown 落盘链路共享。
 */
export function hydrateMarkdownInlineProjectionCitations(
  projection: MarkdownInlineProjection,
  hydration: Readonly<Record<string, CitationHydrationData>> | null | undefined,
  options: MarkdownCitationProjectionOptions = {}
): MarkdownInlineProjection {
  if (!hydration || Object.keys(hydration).length === 0) {
    return projection
  }
  const generateCitationId = options.generateCitationId ?? (() => globalThis.crypto.randomUUID())
  const mergedFragments = mergeAdjacentTextFragments(projection.fragments)
  const hydratedFragments = mergedFragments.flatMap(fragment =>
    fragment.type === 'text'
      ? hydrateTextFragment(fragment, hydration, generateCitationId)
      : [fragment]
  )
  return projectionFromFragments(
    hydratedFragments,
    projection.sourceBlockCount,
    projection.droppedBlockCount
  )
}
