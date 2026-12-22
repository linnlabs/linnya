import { onScopeDispose, readonly, ref } from 'vue';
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
 * 按文档挂载：换文档时重新调用，不能沿用上一份的。
 */
export function useCommentThreadActions(controller: DocumentCommentsController) {
  const notifications = useNotificationStore();
  const navigationScope = useNavigationScope();
  const { message } = useCommentsMessages();
  const resolvingAgentReplied = ref(false);
  let undoNoticeId: number | undefined;

  function reportFailure(result: DocumentCommentActionResult): void {
    if (!result.ok) notifications.show(message(commentFailureMessageKey(result.code)), 'error');
  }

  /** 回复和修改的结果交回输入框：失败时文字留着，原因写在旁边，不另弹提示。 */
  async function reply({ threadId, body, done }: CommentReplySubmitEvent): Promise<void> {
    done(await controller.reply(threadId, body));
  }

  async function edit({ commentId, body, done }: CommentEditSubmitEvent): Promise<void> {
    done(await controller.edit(commentId, body));
  }

  async function restore(commentId: string): Promise<void> {
    reportFailure(await controller.restore(commentId));
  }

  async function remove({ commentId }: CommentDeleteEvent): Promise<void> {
    const result = await controller.remove(commentId);
    if (!result.ok) return reportFailure(result);
    undoNoticeId = notifications.show(message('comments.notice.deleted'), 'info', {
      action: { label: message('comments.action.restore'), onClick: () => void restore(commentId) },
    });
  }

  async function setResolved({ threadId, resolved }: CommentSetResolvedEvent): Promise<void> {
    reportFailure(await controller.setResolved([threadId], resolved));
  }

  async function resolveAgentReplied(threadIds: readonly string[]): Promise<void> {
    resolvingAgentReplied.value = true;
    reportFailure(await controller.setResolved(threadIds, true));
    resolvingAgentReplied.value = false;
  }

  function openConversation({ conversationId }: CommentOpenConversationEvent): void {
    void getWorkspaceNavigationPort().openConversation({ conversationId, scope: navigationScope.currentScope });
  }

  onScopeDispose(() => {
    // 文档已经关掉就没有地方可以撤回；只是收起列表时提示留着，仍能撤回。
    if (undoNoticeId !== undefined && !isDocumentCommentsOpen(controller)) notifications.hide(undoNoticeId);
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
