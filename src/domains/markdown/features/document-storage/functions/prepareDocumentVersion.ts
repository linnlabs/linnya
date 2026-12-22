import { isDeepStrictEqual } from 'node:util';
import type { MarkdownRootEdit } from '@app/schemas';
import {
  type MarkdownDocJson,
  assertMarkdownDocumentBlockIdentities,
  parseMarkdownDocJson,
  validateMarkdownDocJson,
} from '../../normalization/runtime';

/** 比较和入库共用同一次校验的完整正文，不能用会丢失样式和身份的 Markdown 文本判断相等。 */
export function prepareDocumentVersion(content: unknown) {
  const parsed: unknown = typeof content === 'string' ? JSON.parse(content) : content;
  const documentContent = validateMarkdownDocJson(parseMarkdownDocJson(parsed));
  return serializeDocumentVersion(documentContent);
}

/** 只能接收事务内严格读回的版本。doc 的文法是 rootBlock+，原位替换不会改变其他块的准入结果。 */
export function prepareEditorRootEdit(current: MarkdownDocJson, edit: MarkdownRootEdit) {
  const previous = current.content[edit.rootIndex];
  if (!isDeepStrictEqual(previous, edit.before)) return null;

  const replacement = validateMarkdownDocJson(parseMarkdownDocJson({ type: 'doc', content: [edit.after] })).content[0];
  if (replacement.attrs?.id !== previous.attrs?.id) throw new Error('单块编辑不能改变根块身份');
  const content = current.content.slice();
  content[edit.rootIndex] = replacement;
  return serializeDocumentVersion({ ...current, content });
}

/** 正文已经过校验，只改了批注等根块属性时不必重做一遍。 */
export function serializeDocumentVersion(documentContent: MarkdownDocJson) {
  assertMarkdownDocumentBlockIdentities(documentContent);
  return { documentContent, normalizedContentJson: JSON.stringify(documentContent) };
}
