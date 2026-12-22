import { useActionFeedback } from '@linnya/renderer-ui';
import { computed, ref } from 'vue';
import { useConversationLocalization } from '../useConversationLocalization';

/** 回答复制按钮的结果提示。失败时剪贴板没有变化，必须说出来，并比成功多留一会儿。 */
export function useAnswerCopyFeedback() {
  const { conversationMessage } = useConversationLocalization();
  const { feedback: showCopiedText, show } = useActionFeedback(false);
  const copyFailed = ref(false);
  const copiedText = computed(() => conversationMessage(
    copyFailed.value ? 'conversation.turn.export.copyFailed' : 'conversation.turn.action.copied',
  ));

  function showCopyResult(success: boolean): void {
    copyFailed.value = !success;
    show(true, success ? 2000 : 3000);
  }

  return { showCopiedText, copiedText, showCopyResult };
}
