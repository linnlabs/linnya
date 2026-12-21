import { useConversationActivityStore } from '@/domains/conversation/features/conversation-activity';
import { useWorkbenchStore } from '@/domains/workbench';
import type { ConversationNeedsPort } from '@/shared/ports/conversationNeedsPort';
import { countConversationNeeds } from '../functions/countConversationNeeds';

/** 与侧栏角标读同一份汇总，确认框里的件数和用户刚看到的一致。 */
export function createConversationNeedsPort(): ConversationNeedsPort {
  const workbench = useWorkbenchStore();
  const activity = useConversationActivityStore();
  return {
    countNeeds: ids => countConversationNeeds(ids, workbench.summary, id => activity.entries.get(id)),
  };
}
