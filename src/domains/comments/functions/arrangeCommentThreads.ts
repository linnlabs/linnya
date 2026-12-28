import {
  excerptDocumentCommentText,
  locateDocumentCommentQuote,
  sortPlacedCommentThreads,
  type DocumentCommentThread,
  type PlacedCommentThread,
} from '@app/schemas';
import type { DocumentCommentPartDescription } from '@linnya/plugin-host-contract/backend/documentComments';
import type { StoredCommentThread } from '../definitions/commentStore';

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
