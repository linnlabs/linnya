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
  return serializeVersion(documentContent);
}

/** 只能接收事务内严格读回的版本。doc 的文法是 rootBlock+，原位替换不会改变其他块的准入结果。 */
export function prepareEditorRootEdit(current: MarkdownDocJson, edit: MarkdownRootEdit) {
  // 每个前值都与同一份原文核对，任意一处过期就交还完整合并。
  for (const { rootIndex, before } of edit.edits) {
    if (!isDeepStrictEqual(current.content[rootIndex], before)) return null;
  }
  const replacements = validateMarkdownDocJson(parseMarkdownDocJson({
    type: 'doc', content: edit.edits.map(({ after }) => after),
  }));
  const content = current.content.slice();
  edit.edits.forEach(({ rootIndex }, i) => {
    const replacement = replacements.content[i];
    if (replacement.attrs?.id !== current.content[rootIndex].attrs?.id) throw new Error('原位编辑不能改变根块身份');
    content[rootIndex] = replacement;
  });
  return serializeVersion({ ...current, content });
}

function serializeVersion(documentContent: MarkdownDocJson) {
  assertMarkdownDocumentBlockIdentities(documentContent);
  return { documentContent, normalizedContentJson: JSON.stringify(documentContent) };
}
