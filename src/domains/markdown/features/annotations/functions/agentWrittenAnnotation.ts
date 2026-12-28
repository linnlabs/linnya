import {
  admitMarkdownAnnotationComment,
  type MarkdownAnnotation,
  type MarkdownAnnotationAdmission,
} from '@app/schemas';
import { generateEditorAnnotationId } from '../../../../../shared/utils/idUtils';

export type MarkdownAnnotationWriter = Pick<MarkdownAnnotationAdmission, 'author' | 'meta'>;

/**
 * 接纳文件工具新建文档时带的批注。
 *
 * 新文档里还没有用户写过的批注，完整批注注释也是写入者抄来或拼出来的，同样归到写入者名下；
 * 保留注释里自称的来源，会让 Agent 写的批注被当成用户写的，以后连它自己也删不掉。
 */
export function admitWrittenAnnotationComment(
  comment: string,
  writer: MarkdownAnnotationWriter,
): MarkdownAnnotation {
  const annotation = admitMarkdownAnnotationComment(comment, {
    ...writer,
    id: generateEditorAnnotationId(),
    timestamp: new Date().toISOString(),
  });
  // 讨论和每条回复都是本次写入的内容。只有用户能在文档里解决讨论。
  return {
    ...annotation,
    ...writer,
    state: 'confirmed',
    resolvedAt: null,
    replies: annotation.replies.map(reply => ({ ...reply, ...writer })),
  };
}
