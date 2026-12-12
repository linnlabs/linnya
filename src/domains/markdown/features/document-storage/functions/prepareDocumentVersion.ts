import {
  assertMarkdownDocumentBlockIdentities,
  parseMarkdownDocJson,
  validateMarkdownDocJson,
} from '../../normalization/runtime';

/** 比较和入库共用同一次校验的完整正文，不能用会丢失样式和身份的 Markdown 文本判断相等。 */
export function prepareDocumentVersion(content: unknown) {
  const parsed: unknown = typeof content === 'string' ? JSON.parse(content) : content;
  const documentContent = validateMarkdownDocJson(parseMarkdownDocJson(parsed));
  assertMarkdownDocumentBlockIdentities(documentContent);
  return { documentContent, normalizedContentJson: JSON.stringify(documentContent) };
}
