import {
  encodeMarkdownAnnotationComment,
  encodeMarkdownEmptyBlockAnnotationAnchorComment,
  type MarkdownAnnotation,
} from '@app/schemas';
import { indentMarkdownListComment, type MarkdownListLayout } from './markdownListLayout';

/** 正式块与待修改块共用同一种批注写法；空正文先写锚点，再读回时批注才不会挂到相邻块。 */
export function appendMarkdownAnnotationComments(
  body: string,
  annotations: readonly MarkdownAnnotation[],
  listLayout?: MarkdownListLayout,
): string {
  if (annotations.length === 0) return body;
  return [
    body || encodeMarkdownEmptyBlockAnnotationAnchorComment(),
    ...annotations.map(annotation => indentMarkdownListComment(encodeMarkdownAnnotationComment(annotation), listLayout)),
  ].join('\n\n');
}
