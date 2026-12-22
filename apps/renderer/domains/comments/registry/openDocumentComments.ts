import { computed, shallowReactive, toValue, type ComputedRef, type MaybeRefOrGetter } from 'vue';
import type { DocumentCommentAgentRuns } from '../definitions/commentAgents';
import type { DocumentCommentsController } from '../definitions/documentCommentsController';
import { createDocumentCommentAgentRuns } from '../orchestration/createDocumentCommentAgentRuns';

/** 打开着的文档各自的评论。谁拥有评论数据谁登记，顶栏、右侧列表和内容旁的卡片取同一份。 */
const openControllers = shallowReactive(new Map<string, DocumentCommentsController>());
/** 每份打开的文档一份处理状态，跟着评论接口走：文档关掉后手里还拿着旧接口的界面取到的仍是旧的那份，不会写进新的。 */
const agentRunsByController = new WeakMap<DocumentCommentsController, DocumentCommentAgentRuns>();

/** 文档打开并能读到评论时登记，关闭时调用返回的函数注销。没有登记的文档，界面上不出现评论入口。 */
export function registerDocumentComments(controller: DocumentCommentsController): () => void {
  const agentRuns = createDocumentCommentAgentRuns(controller);
  agentRunsByController.set(controller, agentRuns);
  openControllers.set(controller.documentId, controller);
  return () => {
    agentRuns.close();
    // 同一份文档重新打开时，新的登记可能先于旧的注销，不能把新的一起删掉。
    if (isDocumentCommentsOpen(controller)) openControllers.delete(controller.documentId);
  };
}

export function isDocumentCommentsOpen(controller: DocumentCommentsController): boolean {
  return openControllers.get(controller.documentId) === controller;
}

/** 这份文档的评论交给 Agent 处理得怎么样。 */
export function readDocumentCommentAgentRuns(controller: DocumentCommentsController): DocumentCommentAgentRuns {
  const agentRuns = agentRunsByController.get(controller);
  if (!agentRuns) throw new Error(`Comments of ${controller.documentId} were never registered`);
  return agentRuns;
}

export function useDocumentComments(
  documentId: MaybeRefOrGetter<string | null>,
): ComputedRef<DocumentCommentsController | null> {
  return computed(() => {
    const id = toValue(documentId);
    return id === null ? null : openControllers.get(id) ?? null;
  });
}
