import { importMarkdownToDocJson, type MarkdownBlockParser, type MarkdownImportIds } from '../../normalization/runtime';
import type { PendingRevisionMetadata } from '../definitions/pendingRevision';
import type { MarkdownImporter, MarkdownRootBlockJson } from '../definitions/pendingRevisionApply';
import { isRootBlock } from '../functions/pendingRevisionApplyRules';
import { pendingListAttributes } from '../functions/pendingListAttributes';

// 只识别不含语法分隔符的单行正文，不从文件名或操作类型推断块类型。
// 边界空白、缩进、列表、链接、实体和任何可能的行内标记仍由正式解析器解释。
const literalParagraph: MarkdownBlockParser = async text => [{
  block_type: 'BaseBlock',
  structured_content: [{ type: 'text', text }],
  raw_content_fallback: text,
}];

function pendingParser(markdown: string, metadata?: PendingRevisionMetadata | null): MarkdownBlockParser | undefined {
  if (metadata?.blockType === 'html') return async source => [{ block_type: 'HtmlBlock', raw_content_fallback: source }];
  if (markdown.trim() === markdown && /^[\p{L}\p{N} ·，。！？、；：“”‘’（）]+$/u.test(markdown)) return literalParagraph;
}

/** 写入准入与接受共用正式导入链；空字符串表示空块/删除意图，不在这里伪造块身份。 */
export async function importPendingMarkdownRootBlock(
  markdown: string,
  importer: MarkdownImporter = importMarkdownToDocJson,
  metadata?: PendingRevisionMetadata | null,
  ids?: MarkdownImportIds,
): Promise<MarkdownRootBlockJson | null> {
  if (!markdown.trim()) return null;
  // 仅替换可确定的事件生成步骤，节点物化、身份分配和严格 schema 准入保持一致。
  const { docJson } = metadata?.blockType === 'html' || importer === importMarkdownToDocJson
    ? await importMarkdownToDocJson(markdown, pendingParser(markdown, metadata), undefined, ids)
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
