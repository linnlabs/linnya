import { createUserFacingMessage, type UserFacingMessage } from '@app/schemas';
import { documentNodeType, forEachDocumentChild, type DocumentTreeNode } from '../../../functions/documentTree';

/** 根块里放的是什么 → 叫什么。文案在 Renderer 的 workspace 目录里按同一个 key 给出。 */
const BLOCK_NAMES: Readonly<Record<string, readonly [name: string, fallback: string]>> = {
  headingBlock: ['heading', '标题'],
  listItemBlock: ['listItem', '列表项'],
  quoteBlock: ['quote', '引用块'],
  codeBlock: ['code', '代码块'],
  latexBlock: ['formula', '公式'],
  table: ['table', '表格'],
  imageBlock: ['image', '图片'],
  chartBlock: ['chart', '图表'],
  audioBlock: ['audio', '录音'],
  htmlBlock: ['html', 'HTML'],
  fileHtmlBlock: ['html', 'HTML'],
  horizontalRuleBlock: ['divider', '分割线'],
  bibliographyBlock: ['bibliography', '参考文献'],
};

/** 这个根块叫什么。图片、图表等没有文字的块，评论列表靠它说清评论的是什么。 */
export function describeBlockName(root: DocumentTreeNode): UserFacingMessage {
  let type = '';
  forEachDocumentChild(root, child => { type ||= documentNodeType(child); });
  const [name, fallback] = BLOCK_NAMES[type] ?? ['paragraph', '段落'];
  return createUserFacingMessage(`workspace.markdownBlock.${name}`, { fallback });
}
