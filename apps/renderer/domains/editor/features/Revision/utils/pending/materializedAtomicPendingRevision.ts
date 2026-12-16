import type { Editor } from '@tiptap/core';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import { isRecord } from '@linnya/foundation';
import { blockEventsToRootBlockNodes, type BlockEventLike } from '../../../../services/markdownRuntime';
import { applyAtomicPendingItems } from './atomicPendingRevisionApplier';
import { attachCitationHydrationToProjection, processCitationHydration } from './citationHydrationHelper';
import { hydrateReferenceProjection, readPendingDocumentReferenceBindings } from './documentReferenceHydration';
import { executePendingPlanToTr, type PendingExecutionPlan } from './pendingExecutionPlan';
import { classifyPendingMarkdownTopLevelBlock } from './pendingMarkdownRuntime';
import { canResolvePendingMarkdownAsPlainTextFastPath } from './pendingPlainTextFastPath';
import { findRootBlockPosByIdInDoc, materializeAtomicContentBlock } from './pendingRevisionHelpers';
import { getParsedOperation } from './pendingOperation';
import type { ApplyDetail, ParsedPendingRevision } from './pendingRevisionTypes';

interface AtomicItem {
  readonly parsed: ParsedPendingRevision;
  readonly plan: Extract<PendingExecutionPlan, { kind: 'block-replace' | 'block-remove' }>;
}

/** 原块没有可比较的行内文字。先物化完整目标，避免把转换后生成的正文又作为新增文字插入一次。 */
async function replaceHtmlWithContent(doc: ProseMirrorNode, parsed: ParsedPendingRevision, event: BlockEventLike) {
  const metadata = parsed.metadata?.citation_hydration;
  const { hydration } = await processCitationHydration(parsed.newMarkdown ?? '', isRecord(metadata) ? metadata : undefined,
    { operation: 'update', blockId: parsed.blockId ?? '' });
  const bindings = readPendingDocumentReferenceBindings(parsed.metadata);
  const usedReferences = new Set<string>();
  const [root] = blockEventsToRootBlockNodes([event], doc.type.schema, {
    hydrateProjection: projection => hydrateReferenceProjection(
      attachCitationHydrationToProjection(projection, hydration), bindings, usedReferences,
    ),
  });
  const content = root?.firstChild;
  if (!content) throw new Error('无法生成审阅内容块。');
  const spacing = parsed.metadata?.listSeparatorBefore;
  return content.type.name === 'listItemBlock' && (spacing === 'tight' || spacing === 'loose')
    ? content.type.createChecked({ ...content.attrs, separatorBefore: spacing }, content.content)
    : content;
}

/** 图表和图片已由各自准入处理；其余原子块统一物化，多块/未知类型在任何文档改动前失败。 */
export async function partitionMaterializedAtomicPendingRevisions(doc: ProseMirrorNode, revisions: readonly ParsedPendingRevision[]) {
  const items: AtomicItem[] = [];
  const others: ParsedPendingRevision[] = [];
  const failures: ApplyDetail[] = [];
  for (const parsed of revisions) {
    const operation = getParsedOperation(parsed);
    const position = parsed.blockId ? findRootBlockPosByIdInDoc(doc, parsed.blockId) : null;
    const current = position === null ? null : doc.nodeAt(position)?.firstChild;
    if (operation === 'delete') {
      if (current?.type.name === 'htmlBlock' || current?.type.name === 'latexBlock' || current?.type.name === 'horizontalRuleBlock') {
        items.push({ parsed, plan: { kind: 'block-remove' } });
      } else others.push(parsed);
      continue;
    }
    const markdown = parsed.newMarkdown ?? '';
    // HTML 的原文属于属性，不能先转为文字再比较。分割线等既有块保留原来的插入标记语义。
    const replacesHtml = operation === 'update' && current?.type.name === 'htmlBlock';
    if (!replacesHtml && canResolvePendingMarkdownAsPlainTextFastPath(markdown)) {
      others.push(parsed);
      continue;
    }
    try {
      // 全文已识别的 HTML 续行脱离列表后可能满足缩进代码规则。与接受端一样重放原始块。
      const classification = parsed.metadata?.blockType === 'html'
        ? { status: 'atomic-block' as const, event: { block_type: 'HtmlBlock', raw_content_fallback: markdown } }
        : await classifyPendingMarkdownTopLevelBlock(markdown, { operation, blockId: parsed.blockId ?? undefined });
      if (classification.status === 'atomic-block') {
        items.push({ parsed, plan: { kind: 'block-replace', contentBlock: materializeAtomicContentBlock(doc.type.schema, classification.event) } });
      } else if (replacesHtml && (classification.status === 'single-block' || classification.status === 'table')) {
        const contentBlock = await replaceHtmlWithContent(doc, parsed, classification.event);
        items.push({ parsed, plan: { kind: 'block-replace', contentBlock } });
      } else if (classification.status === 'multiple-meaningful-blocks' || classification.status === 'unsupported-single-block') {
        throw new Error(classification.status === 'multiple-meaningful-blocks'
          ? `Pending 必须对应一个 rootBlock，实际为 ${classification.totalBlocks}`
          : `Pending 不支持的块类型：${classification.blockType}`);
      } else others.push(parsed);
    } catch (error) {
      failures.push({ id: parsed.id, blockId: parsed.blockId, operation, success: false,
        reason: error instanceof Error ? error.message : String(error) });
    }
  }
  return { items, others, failures };
}

export function applyMaterializedAtomicPendingItems(editor: Editor, items: readonly AtomicItem[]) {
  return applyAtomicPendingItems(editor, items, (tr, blockPos, plan) =>
    executePendingPlanToTr({ tr, blockPos, plan, revisionId: 'atomic' }));
}
