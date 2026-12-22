import type { DocumentCommentLabel } from '@app/schemas';
import type { DocumentTypeBackendReadDatabase } from './documentTypeBackendHook';

/** 文档里可以挂评论的一部分，按它现在的内容给出。 */
export interface DocumentCommentPartDescription {
  /** 由文档类型定义的稳定编号，例如一条记录、一个格子、一页里的一个元素。 */
  readonly part: string;
  /** 这一部分叫什么。固定文案用本地化消息，用户自己的内容直接给文字。 */
  readonly label: DocumentCommentLabel;
  /** 现在的全部文字，用来摘录和判断原文有没有改动；图片、连线等没有文字的为 null。 */
  readonly text: string | null;
  /** 在内容里的先后，评论列表按它排序。 */
  readonly order: number;
}

/** 声明这项能力的文档类型就支持评论。存储、权限、回复、列表和命令行都由 Host 提供，类型只需要认得自己的内容。 */
export interface DocumentCommentsCapability {
  /**
   * 说明这些部分现在的样子。已经没有的、进了类型自己回收站的不返回，评论会写明内容已删除，内容恢复后自动接回。
   * 在读写评论的过程中同步调用：只读，不得开启事务，也不得按 `part` 逐个查询整份文档。
   */
  readonly describeParts: (params: {
    readonly db: DocumentTypeBackendReadDatabase;
    readonly documentId: string;
    readonly parts: readonly string[];
  }) => readonly DocumentCommentPartDescription[];
}
