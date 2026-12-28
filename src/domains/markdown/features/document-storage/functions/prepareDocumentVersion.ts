import { isDeepStrictEqual } from 'node:util';
import { countDocumentTextUnits } from '@linnya/markdown-document-core/document-text-units';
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
  assertMarkdownDocumentBlockIdentities(documentContent);
  return serializeVersion(documentContent);
}

/** 只接受从数据库严格读回的版本，提交时还须核对整版原文。doc 的文法是 rootBlock+，原位替换不会改变其他块的准入结果。 */
export function prepareEditorRootEdit(
  current: MarkdownDocJson,
  edit: MarkdownRootEdit,
  verifiedCharCount?: number,
) {
  const documentContent = applyEditorRootEdits(current, edit.edits);
  if (!documentContent) return null;
  let charCount = verifiedCharCount;
  if (charCount !== undefined) {
    // 英文单词可以跨越同一段内不同样式的文本节点，不能只数修改的字符串。
    for (const { rootIndex } of edit.edits) {
      charCount += countDocumentTextUnits(documentContent.content[rootIndex]) - countDocumentTextUnits(current.content[rootIndex]);
    }
  }
  return serializeVersion(documentContent, charCount ?? countDocumentTextUnits(documentContent));
}

/** 审阅还要替换提议，先只生成已核对的草稿，避免把中间版本整篇计字和序列化。 */
export function applyEditorRootEdits(current: MarkdownDocJson, edits: MarkdownRootEdit['edits']) {
  // 每个前值都与同一份原文核对，任意一处过期就交还完整合并。
  for (const { rootIndex, before } of edits) {
    // PM 补齐旧稿默认属性时可能生成无原型 attrs，IPC 后同一份属性是普通对象。只比较数据。
    if (!isDeepStrictEqual(current.content[rootIndex], before, { skipPrototype: true })) return null;
  }
  const replacements = validateMarkdownDocJson(parseMarkdownDocJson({
    type: 'doc', content: edits.map(({ after }) => after),
  }));
  const content = current.content.slice();
  edits.forEach(({ rootIndex }, i) => {
    const replacement = replacements.content[i];
    if (replacement.attrs?.id !== current.content[rootIndex].attrs?.id) throw new Error('原位编辑不能改变根块身份');
    content[rootIndex] = replacement;
  });
  // 每个替换根与原位置同身份，整篇的根 ID 序列和唯一性结论均未改变。
  return { ...current, content };
}

/** 正文已经过校验，只改了批注等根块属性时不必重做一遍。块身份由调用方保证，这里不再核对。 */
export function serializeVersion(documentContent: MarkdownDocJson, charCount?: number) {
  return { documentContent, normalizedContentJson: JSON.stringify(documentContent), charCount };
}
