import { onScopeDispose, readonly, ref, toValue, type MaybeRefOrGetter } from 'vue';
import { useNavigationScope } from '@/app/navigation';
import { useNotificationStore } from '@/app/notification';
import { getWorkspaceNavigationPort } from '@/shared/ports/workspaceNavigationPort';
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
import { commentFailureMessageKey } from '../functions/commentPresentation';
import { useCommentsMessages } from '../locales/commentMessages';
import { isDocumentCommentsOpen } from '../registry/openDocumentComments';

/**
 * 卡片和列表发出的操作都从这里落到这份文档的评论上，几处的提示和撤回保持一致。
 * 接收 getter 或 ref 时每次操作取当前接口：同一文档重新打开换了新接口后，后续操作不会打在旧接口上；
 * 删除后的“撤回”与退出时是否收起提示，仍绑定删除那一刻的接口。
 */
export function useCommentThreadActions(
  controllerSource: MaybeRefOrGetter<DocumentCommentsController>,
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
    done(await currentController().reply(threadId, body));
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
    },
    resolveAgentReplied,
    resolvingAgentReplied: readonly(resolvingAgentReplied),
  };
}
