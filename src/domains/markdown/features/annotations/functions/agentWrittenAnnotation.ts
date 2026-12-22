import {
  admitMarkdownAnnotationComment,
  type MarkdownAnnotation,
  type MarkdownAnnotationAdmission,
} from '@app/schemas';
import { generateEditorAnnotationId } from '../../../../../shared/utils/idUtils';

export type MarkdownAnnotationWriter = Pick<MarkdownAnnotationAdmission, 'author' | 'meta'>;

/** Agent 与命令行都经文件工具写文档，两者写出的批注用同一个写入者身份。 */
export function agentAnnotationWriter(runId: string | undefined): MarkdownAnnotationWriter {
  return { author: 'AI', meta: { source: 'agent', ...(runId ? { runId } : {}) } };
}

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
  return { ...annotation, ...writer };
}
