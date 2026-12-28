import { onScopeDispose, readonly, ref, toValue, type MaybeRefOrGetter } from 'vue';
import { useNavigationScope } from '@/app/navigation';
import { useNotificationStore } from '@/app/notification';
import { getWorkspaceNavigationPort } from '@/shared/ports/workspaceNavigationPort';
import type {
  CommentAgentActionResult,
  CommentAgentBatchEvent,
  CommentAgentDirectory,
  CommentAgentRetryEvent,
} from '../definitions/commentAgents';
import type {
  CommentDeleteEvent,
  CommentEditSubmitEvent,
  CommentOpenConversationEvent,
  CommentReplySubmitEvent,
  CommentSetResolvedEvent,
} from '../definitions/commentUi';
import type {
  DocumentCommentActionResult,
  DocumentCommentsController,
} from '../definitions/documentCommentsController';
import { formatCommentAgentFailure } from '../functions/commentAgentRuns';
import { commentFailureMessageKey } from '../functions/commentPresentation';
import { useCommentsMessages } from '../locales/commentMessages';
import { isDocumentCommentsOpen, readDocumentCommentAgentRuns } from '../registry/openDocumentComments';
import { handOverMentionedComment } from './handOverMentionedComment';

/**
 * 卡片和列表发出的操作都从这里落到这份文档的评论上，几处的提示和撤回保持一致。
 * 接收 getter 或 ref 时每次操作取当前接口：同一文档重新打开换了新接口后，后续操作不会打在旧接口上；
 * 删除后的“撤回”与退出时是否收起提示，仍绑定删除那一刻的接口。
 */
export function useCommentThreadActions(
  controllerSource: MaybeRefOrGetter<DocumentCommentsController>,
  /** Host 提供的 Agent 名单与模型；没有时评论照常写，只是不能交给 Agent。 */
  agentsSource?: MaybeRefOrGetter<CommentAgentDirectory | undefined>,
) {
  const notifications = useNotificationStore();
  const navigationScope = useNavigationScope();
  const { message } = useCommentsMessages();
  const resolvingAgentReplied = ref(false);
  let undoNoticeId: number | undefined;
  let undoController: DocumentCommentsController | null = null;

  function currentController(): DocumentCommentsController {
    return toValue(controllerSource);
  }

  function reportFailure(result: DocumentCommentActionResult): void {
    if (!result.ok) notifications.show(message(commentFailureMessageKey(result.code)), 'error');
  }

  /** 回复和修改的结果交回输入框：失败时文字留着，原因写在旁边，不另弹提示。 */
  async function reply({ threadId, body, done }: CommentReplySubmitEvent): Promise<void> {
    const controller = currentController();
    const result = await controller.reply(threadId, body);
    // 先交出去再清空输入框：菜单里选过谁跟着草稿一起清掉。
    if (result.ok) handOverMentionedComment({ controller, agents: toValue(agentsSource), threadId, body });
    done(result);
  }

  async function edit({ commentId, body, done }: CommentEditSubmitEvent): Promise<void> {
    done(await currentController().edit(commentId, body));
  }

  async function restore(
    controller: DocumentCommentsController,
    commentId: string,
  ): Promise<void> {
    reportFailure(await controller.restore(commentId));
  }

  async function remove({ commentId }: CommentDeleteEvent): Promise<void> {
    const controller = currentController();
    const result = await controller.remove(commentId);
    if (!result.ok) return reportFailure(result);
    undoController = controller;
    undoNoticeId = notifications.show(message('comments.notice.deleted'), 'info', {
      action: {
        label: message('comments.action.restore'),
        onClick: () => void restore(controller, commentId),
      },
    });
  }

  async function changeResolved(threadIds: readonly string[], resolved: boolean): Promise<void> {
    const controller = currentController();
    const result = await controller.setResolved(threadIds, resolved);
    reportFailure(result);
    // 改完以后这条就从眼前移走了，不再是“正在看”，否则内容上会一直替它加深，却没有卡片可以收起。
    const { activeThreadId } = controller;
    if (result.ok && activeThreadId.value !== null && threadIds.includes(activeThreadId.value)) activeThreadId.value = null;
  }

  async function setResolved({ threadId, resolved }: CommentSetResolvedEvent): Promise<void> {
    await changeResolved([threadId], resolved);
  }

  async function resolveAgentReplied(threadIds: readonly string[]): Promise<void> {
    resolvingAgentReplied.value = true;
    await changeResolved(threadIds, true);
    resolvingAgentReplied.value = false;
  }

  function reportAgentFailure(result: CommentAgentActionResult, agents: CommentAgentDirectory): void {
    if (!result.ok) notifications.show(formatCommentAgentFailure(result.reason, agents, message), 'error');
  }

  /** 重试交给上次那个 Agent；再失败时原因仍写在这条讨论上，不另弹提示。 */
  function retryAgent({ threadId, agentId }: CommentAgentRetryEvent): void {
    const agents = toValue(agentsSource);
    if (!agents) return;
    void readDocumentCommentAgentRuns(currentController())
      .start({ threadIds: [threadId], agentId, model: agents.modelForAgent(agentId), message: null });
  }

  async function stopAgent(threadId: string): Promise<void> {
    const agents = toValue(agentsSource);
    const result = await readDocumentCommentAgentRuns(currentController()).stop(threadId);
    if (agents) reportAgentFailure(result, agents);
  }

  /** 只有一条时和在评论里 @ 一样，不带说明；几条时同一个原因只提示一次。 */
  async function handOver({ threadIds, agentId }: CommentAgentBatchEvent): Promise<void> {
    const agents = toValue(agentsSource);
    if (!agents) return;
    const many = threadIds.length > 1;
    const result = await readDocumentCommentAgentRuns(currentController()).start({
      threadIds, agentId, model: agents.modelForAgent(agentId),
      message: many ? message('comments.agent.batch.message', { count: threadIds.length }) : null,
    });
    if (many) reportAgentFailure(result, agents);
  }

  function openConversation({ conversationId }: CommentOpenConversationEvent): void {
    void getWorkspaceNavigationPort().openConversation({ conversationId, scope: navigationScope.currentScope });
  }

  onScopeDispose(() => {
    // 文档已经关掉就没有地方可以撤回；只是收起列表时提示留着，仍能撤回。
    if (
      undoNoticeId !== undefined &&
      undoController !== null &&
      !isDocumentCommentsOpen(undoController)
    ) {
      notifications.hide(undoNoticeId);
    }
  });

  return {
    /** 交给 `CommentThread`、`CommentThreadGroup`、`CommentList` 的 `v-on`。 */
    threadEvents: {
      reply,
      edit,
      delete: remove,
      'set-resolved': setResolved,
      'open-conversation': openConversation,
      'retry-agent': retryAgent,
      'stop-agent': stopAgent,
    },
    handOver,
    resolveAgentReplied,
    resolvingAgentReplied: readonly(resolvingAgentReplied),
  };
}
