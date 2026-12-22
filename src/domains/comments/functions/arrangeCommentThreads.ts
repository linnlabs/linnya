import {
  excerptDocumentCommentText,
  locateDocumentCommentQuote,
  type DocumentCommentThread,
} from '@app/schemas';
import type { DocumentCommentPartDescription } from '@linnya/plugin-host-contract/backend/documentComments';
import type { StoredCommentThread } from '../definitions/commentStore';

/** 一条讨论在内容里的位置：第几部分、部分里从哪个字开始。 */
export interface PlacedCommentThread {
  readonly thread: DocumentCommentThread;
  readonly order: number;
  readonly start: number;
}

/** 按内容先后排列；同一处的按写的先后，内容已删除的在最后。两种存放处共用这一个顺序。 */
export function sortPlacedCommentThreads(placed: readonly PlacedCommentThread[]): DocumentCommentThread[] {
  const deletedLast = (value: PlacedCommentThread) => value.thread.anchor === 'deleted' ? 1 : 0;
  return [...placed].sort((left, right) => deletedLast(left) - deletedLast(right)
    || left.order - right.order
    || left.start - right.start
    || left.thread.createdAt - right.thread.createdAt).map(value => value.thread);
}

function placeThread(
  stored: StoredCommentThread,
  part: DocumentCommentPartDescription | undefined,
): PlacedCommentThread {
  // 名称和摘录都用写评论时留下的，删掉以后仍说得清评论的是什么。
  if (!part) return { thread: { ...stored, anchor: 'deleted' }, order: 0, start: 0 };
  const { quote, excerpt } = stored.target;
  const match = quote && locateDocumentCommentQuote(block => (block === 0 ? part.text : null), quote);
  const intact = quote ? match?.intact === true : excerptDocumentCommentText(part.text) === excerpt;
  return {
    // 部分还在时用它现在的名称（页码、记录标题会变），摘录仍是当时的，界面靠它显示改动前的原文。
    thread: { ...stored, target: { ...stored.target, label: part.label }, anchor: intact ? 'current' : 'changed' },
    order: part.order,
    start: match?.start ?? 0,
  };
}

/** 对照内容现在的样子，算出每条讨论还指不指得到，并排好先后。 */
export function arrangeCommentThreads(
  threads: readonly StoredCommentThread[],
  parts: readonly DocumentCommentPartDescription[],
): DocumentCommentThread[] {
  const partById = new Map(parts.map(part => [part.part, part]));
  return sortPlacedCommentThreads(threads.map(thread => placeThread(thread, partById.get(thread.target.part))));
}
