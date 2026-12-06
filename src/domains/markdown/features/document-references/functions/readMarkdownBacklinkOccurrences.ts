import { JsonValueSchema, type JsonValue } from '@app/schemas';
import { findTextMentions, readReferenceOccurrences, type InlineAtomText, type OccurrenceContext } from '@linnya/markdown-document-core/reference-occurrences';
import { readReferenceSectionTitle, readWorkspaceReferenceRoots } from '@linnya/markdown-document-core/references';
import type { MarkdownPendingRevisionLike } from '../../pending-revisions';
import { importMarkdownToDocJsonSync } from '../../normalization/runtime';
import type { MarkdownDocJson } from '../../normalization/types';
import { parsePendingMetadata } from '../../pending-revisions/functions/pendingRevisionApplyRules';
import { readPendingDocumentReferenceBindings } from './markdownReferenceContent';

export interface MarkdownBacklinkOccurrence {
  readonly referenceId: string;
  /** confirmed：在正文里；pending：只在待接受的修订里。 */
  readonly state: 'confirmed' | 'pending';
  /** 跳过去时滚到的根块；待接受的是那条修订所在的块（插入的修订在正文里有占位块）。 */
  readonly blockId: string;
  readonly section: string | null;
  readonly context: OccurrenceContext;
  /** 正文里的引用所在块有待处理修订，且修订里没有这个引用：接受修订会删掉它。 */
  readonly pendingRemoval: boolean;
}

export interface MarkdownTextMention {
  readonly blockId: string;
  readonly ordinal: number;
  readonly section: string | null;
  readonly context: OccurrenceContext;
  readonly linkable: boolean;
}

/** 按修订的持久绑定把引用节点放回修订正文（文档存储服务提供）。 */
type HydratePending = (content: MarkdownDocJson, metadata: unknown) => MarkdownDocJson;

interface MarkdownSourceBody {
  /** 来源当前正文（基线）。 */
  readonly content: JsonValue;
  readonly pendings: readonly MarkdownPendingRevisionLike[];
  /** 来源文档名，用来认出文档开头的标题，不把它当成一节。 */
  readonly sourceTitle: string;
  readonly atomText: InlineAtomText;
}

/** 修订里的 Markdown 按持久绑定恢复成正文 JSON；块 ID 统一记成修订所在的块，跳转只需要它。 */
function readPendingContent(pending: MarkdownPendingRevisionLike, hydrate: HydratePending): JsonValue | null {
  if (!pending.new_markdown?.trim()) return null;
  const parsed = importMarkdownToDocJsonSync(pending.new_markdown).docJson;
  if (!parsed) return null;
  const hydrated = hydrate(parsed, parsePendingMetadata(pending.meta_json));
  return JsonValueSchema.parse({ ...hydrated, content: hydrated.content.map(root => ({ ...root, attrs: { ...root.attrs, id: pending.target_block_id } })) });
}

function pendingReferenceIds(pending: MarkdownPendingRevisionLike): Set<string> {
  return new Set(readPendingDocumentReferenceBindings(parsePendingMetadata(pending.meta_json)).map(binding => binding.referenceId));
}

/**
 * 一篇 Markdown 来源里指向目标的每一处引用。referenceIds 来自引用索引：基线与待接受修订里的引用都在索引里，
 * 在基线正文里找到的是已确认的，只在修订里的是待接受的。按正文顺序，待接受的排在后面。
 */
export function readMarkdownBacklinkOccurrences(
  source: MarkdownSourceBody & { readonly hydratePending: HydratePending },
  referenceIds: ReadonlySet<string>,
): MarkdownBacklinkOccurrence[] {
  const roots = readWorkspaceReferenceRoots(source.content);
  const section = (blockId: string) => readReferenceSectionTitle(roots, blockId, source.sourceTitle);
  const pendingByBlock = new Map(source.pendings.map(pending => [pending.target_block_id, pending]));
  const result: MarkdownBacklinkOccurrence[] = [];
  for (const occurrence of readReferenceOccurrences(source.content, source.atomText).values()) {
    if (!referenceIds.has(occurrence.referenceId)) continue;
    const pending = pendingByBlock.get(occurrence.rootBlockId);
    result.push({
      referenceId: occurrence.referenceId,
      state: 'confirmed',
      blockId: occurrence.rootBlockId,
      section: section(occurrence.rootBlockId),
      context: occurrence.context,
      pendingRemoval: pending !== undefined && !pendingReferenceIds(pending).has(occurrence.referenceId),
    });
  }
  const found = new Set(result.map(occurrence => occurrence.referenceId));
  for (const pending of source.pendings) {
    const proposed = [...pendingReferenceIds(pending)].filter(id => referenceIds.has(id) && !found.has(id));
    if (!proposed.length) continue;
    const content = readPendingContent(pending, source.hydratePending);
    if (!content) continue;
    const occurrences = readReferenceOccurrences(content, source.atomText);
    for (const referenceId of proposed) {
      const occurrence = occurrences.get(referenceId);
      if (!occurrence) continue;
      found.add(referenceId);
      result.push({ referenceId, state: 'pending', blockId: pending.target_block_id, section: section(pending.target_block_id), context: occurrence.context, pendingRemoval: false });
    }
  }
  return result;
}

/**
 * 来源正文里写到 phrase、但没建引用的地方。只看基线：待接受修订里的文字还不算数。
 * 所在块有待处理修订时不能直接设为引用（修订整块替换，接受后会冲掉新建的引用），仍列出供查看。
 */
export function findMarkdownTextMentions(source: MarkdownSourceBody, phrase: string): MarkdownTextMention[] {
  const roots = readWorkspaceReferenceRoots(source.content);
  const pendingBlocks = new Set(source.pendings.map(pending => pending.target_block_id));
  return findTextMentions(source.content, phrase, source.atomText).map(mention => ({
    blockId: mention.rootBlockId,
    ordinal: mention.ordinal,
    section: readReferenceSectionTitle(roots, mention.rootBlockId, source.sourceTitle),
    context: mention.context,
    linkable: !pendingBlocks.has(mention.rootBlockId),
  }));
}
