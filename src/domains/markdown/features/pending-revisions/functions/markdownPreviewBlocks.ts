/**
 * @file markdownPreviewBlocks.ts
 * @description 合并待确认修订，供文档读取与部分审阅写回共用可见块顺序。
 *
 * 设计目标：
 * - 让 AI 在 read 时直接看到“当前文章状态”（base + pending 的合并结果）
 * - 不依赖位置索引；块定位由 ref（由 blockId 计算）保证稳定
 * - 不做防御性“猜测修复”，只按 pending_revisions 表的真实数据合并
 */

import { isRecord } from '@linnya/foundation';
import { isMarkdownHtmlBlock, parseMarkdownToBlocksInNodeSync, type MarkdownDocJson } from '../../normalization';
import {
  createMarkdownListLayout, markdownListItem, reindentMarkdownListItem, type MarkdownListItem,
} from '../../../shared/functions/markdownListLayout';
import { appendMarkdownAnnotationComments } from '../../../shared/functions/appendMarkdownAnnotationComments';
import { flattenMarkdownDocumentBlocks, type FlattenedMarkdownBlock } from '../../../shared/markdownBlockProjection';
import type { MarkdownPendingRevisionLike } from '../definitions/pendingRevisionView';
import type { PendingRevisionMetadata } from '../definitions/pendingRevision';
import { parsePendingMetadata, resolvePendingOperation } from './pendingRevisionApplyRules';
import { pendingListAttributes } from './pendingListAttributes';

type VisibleBlock = Omit<FlattenedMarkdownBlock, 'listItem'> & {
  readonly listItem?: MarkdownListItem;
  /** 提议只有正文，等父项缩进确定后再接上原块的批注。未改的块 text 已含批注。 */
  readonly bodyOnly?: true;
};

function projectPendingBlock(
  block: FlattenedMarkdownBlock, text: string, metadata: PendingRevisionMetadata | null,
): VisibleBlock {
  const { blockId, index, ref, annotations } = block;
  const projected = { blockId, index, ref, text, bodyOnly: true as const, ...(annotations ? { annotations } : {}) };
  if (isMarkdownHtmlBlock(text, metadata?.blockType)) return { ...projected, html: true };
  // 新提议用 null 明示非列表。没有间隔字段的旧提议也交给正式单块解析器识别。
  if (metadata?.listSeparatorBefore === null) return projected;
  const [event] = parseMarkdownToBlocksInNodeSync(text);
  if (event?.block_type !== 'ListItemBlock') return projected;
  const attrs = pendingListAttributes(metadata);
  return {
    ...projected,
    listItem: markdownListItem({
      ...(isRecord(event.attrs) ? event.attrs : {}),
      listType: event.list_type, level: attrs.level ?? event.list_level,
    }),
    listSeparatorBefore: attrs.separatorBefore ?? block.listSeparatorBefore ?? 'loose',
  };
}

/**
 * 把 pending revisions 合并到 baseBlocks，生成 previewBlocks。
 *
 * 合并规则（严格基于 pending 表）：
 * - update/insert：将目标块的 text 替换为 pending.new_markdown
 * - delete：在 preview 中移除该块
 * - 批注属于 rootBlock，不在提议里；替换正文后仍要写出，否则 Agent 看不到它，下次写入会被当成删除批注
 *
 * insertEmptyBlockAfter 会先在 content_json 中创建正式空 rootBlock，因此 insert pending 的目标块
 * 必须已经存在。缺失目标块表示上游数据不一致，读取投影不能根据 anchor 猜测或补造实体。
 */
export function buildMarkdownPreviewBlocks(params: {
  baseBlocks: readonly FlattenedMarkdownBlock[];
  pendings: readonly MarkdownPendingRevisionLike[];
  /** 与 baseBlocks 的投影选项一致；只比较正文时关闭。 */
  includeAnnotations?: boolean;
}): FlattenedMarkdownBlock[] {
  const { baseBlocks, pendings } = params;

  const pendingByBlockId = new Map(pendings.map(pending => [pending.target_block_id, pending]));

  // 先按基线顺序合并，跳过不可见的删除项。
  const preview: VisibleBlock[] = [];

  for (const block of baseBlocks) {
    const pending = pendingByBlockId.get(block.blockId);
    if (!pending) {
      preview.push(block);
      continue;
    }

    const meta = parsePendingMetadata(pending.meta_json);
    // operation 已是 pending 表的正式字段；meta_json 只服务旧行回放，不能反向覆盖正式事实。
    const op = resolvePendingOperation(pending, meta);

    const markdown = pending.new_markdown?.trim() ? pending.new_markdown : '';
    // 正文被清空但仍带批注的段落还在稿里，由空段落锚点承载批注。
    if (op === 'delete' || (!markdown && !block.annotations)) continue;

    preview.push(projectPendingBlock(block, markdown, meta));
  }

  // 删除、占位插入和父项改号都会改变后续项的实际起始列。只改预览，保留旧提议原文与 revision。
  const lists = createMarkdownListLayout();
  return preview.map(({ listItem, bodyOnly, ...block }) => {
    const layout = listItem ? lists.next(listItem) : undefined;
    if (!layout && block.text) lists.reset();
    const body = layout ? reindentMarkdownListItem(block.text, layout.indent) : block.text;
    const text = bodyOnly && params.includeAnnotations !== false
      ? appendMarkdownAnnotationComments(body, block.annotations ?? [], layout) : body;
    return { ...block, ...(layout ? { listItem: layout } : {}), text };
  });
}

/** 行内决策只提交单块。父项也可能在待审，不能只按基线或单块空格数确定写回列。 */
export function projectRemainingListMarkdown(
  baseline: MarkdownDocJson, pendings: readonly MarkdownPendingRevisionLike[], blockId: string,
  remaining: { readonly markdown: string; readonly metadata: PendingRevisionMetadata },
): string {
  // 未记录全文层级的旧提议仍用独立块格式，保证下一次独立读取仍是同一层级。
  if (pendingListAttributes(remaining.metadata).level === undefined || !remaining.markdown) return remaining.markdown;
  const baseBlocks = flattenMarkdownDocumentBlocks(baseline, { includeAnnotations: false, skipBlockRefs: true });
  const visible = buildMarkdownPreviewBlocks({
    baseBlocks,
    includeAnnotations: false,
    pendings: pendings.map(row => row.target_block_id === blockId ? { ...row, new_markdown: remaining.markdown } : row),
  });
  const target = visible.find(block => block.blockId === blockId);
  if (!target) throw new Error(`待审列表项不存在: ${blockId}`);
  return target.text;
}
