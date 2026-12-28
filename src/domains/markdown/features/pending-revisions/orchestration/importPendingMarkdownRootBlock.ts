import { importMarkdownToDocJson, type MarkdownImportIds } from '../../normalization/runtime';
import type { PendingRevisionMetadata } from '../definitions/pendingRevision';
import type { MarkdownImporter, MarkdownRootBlockJson } from '../definitions/pendingRevisionApply';
import { isRootBlock } from '../functions/pendingRevisionApplyRules';
import { pendingListAttributes } from '../functions/pendingListAttributes';

/** 写入准入与接受共用正式导入链；空字符串表示空块/删除意图，不在这里伪造块身份。 */
export async function importPendingMarkdownRootBlock(
  markdown: string,
  importer: MarkdownImporter = importMarkdownToDocJson,
  metadata?: PendingRevisionMetadata | null,
  ids?: MarkdownImportIds,
): Promise<MarkdownRootBlockJson | null> {
  if (!markdown.trim()) return null;
  // 全文已确定范围，重放同一个事件走正式物化和 schema 校验，避免单块分词丢失列表上下文。
  const html = metadata?.blockType === 'html';
  const { docJson } = html || importer === importMarkdownToDocJson
    ? await importMarkdownToDocJson(
      markdown,
      html ? async source => [{ block_type: 'HtmlBlock', raw_content_fallback: source }] : undefined,
      undefined,
      ids,
    )
    : await importer(markdown);
  if (!docJson) throw new Error('Pending Markdown 解析未返回正文');
  const roots = docJson.content.filter(isRootBlock);
  if (roots.length !== 1) {
    throw new Error(`Pending 必须对应一个 rootBlock，实际为 ${roots.length}。本次写入未提交。`);
  }
  const root = roots[0];
  const child = root.content?.[0];
  if (child?.type !== 'listItemBlock') return root;
  return {
    ...root,
    content: [{ ...child, attrs: { ...child.attrs, ...pendingListAttributes(metadata) } }],
  };
}
