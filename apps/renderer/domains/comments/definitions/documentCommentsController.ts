import type { ComputedRef, Ref } from 'vue';
import type { DocumentCommentFailureCode, DocumentCommentQuote, DocumentCommentThread } from '@app/schemas';

export type DocumentCommentActionResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly code: DocumentCommentFailureCode };

/**
 * 一份打开的文档的评论：数据和能做的事。
 *
 * Markdown 由编辑器提供（评论在正文里，未保存的改动也算数），其他类型由共用评论表提供。
 * 卡片、列表和弹层只认这个接口，不知道评论存在哪里。
 * 做不成的事都用结果说明原因，不抛出：界面靠它决定保留草稿还是提示。
 */
export interface DocumentCommentsController {
  readonly documentId: string;
  readonly loadState: ComputedRef<'loading' | 'ready' | 'failed'>;
  /** 全部讨论，含已解决的，按内容先后排列，内容已删除的在最后。 */
  readonly threads: ComputedRef<readonly DocumentCommentThread[]>;
  /** 正在看的那一条：列表、内容旁的卡片和内容上的标记共用，点其中一处，另外两处跟着变。 */
  readonly activeThreadId: Ref<string | null>;
  create(input: {
    readonly part: string;
    readonly quote: DocumentCommentQuote | null;
    readonly body: string;
  }): Promise<DocumentCommentActionResult>;
  reply(threadId: string, body: string): Promise<DocumentCommentActionResult>;
  edit(commentId: string, body: string): Promise<DocumentCommentActionResult>;
  /** 删除后由界面给一次“撤回”，撤回即 {@link restore}。 */
  remove(commentId: string): Promise<DocumentCommentActionResult>;
  restore(commentId: string): Promise<DocumentCommentActionResult>;
  setResolved(threadIds: readonly string[], resolved: boolean): Promise<DocumentCommentActionResult>;
  /** 等到已经写下的评论后端都读得到为止，返回成没成。交给 Agent 之前要等它：后端按编号去读这几条。 */
  whenSaved(): Promise<boolean>;
  /** 把内容滚到这条评论所在的地方；内容已删除时返回 false。 */
  reveal(threadId: string): Promise<boolean>;
}
