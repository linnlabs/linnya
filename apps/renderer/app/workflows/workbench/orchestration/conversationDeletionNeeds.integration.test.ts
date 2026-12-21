import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, expect, it } from 'vitest';
import type { ConversationActivity } from '@app/schemas';
import type { WorkbenchNeed, WorkbenchSummary } from '@app/schemas/workbench';
import { registerMessageCatalogs, unregisterMessageCatalogOwner, useLocalizationStore } from '@app/localization';
import { CONVERSATION_MESSAGE_CATALOG } from '@/domains/conversation/definitions/conversationMessageCatalog';
import { useConversationActivityStore } from '@/domains/conversation/features/conversation-activity/store/conversationActivityStore';
import { confirmConversationDeletion } from '@/domains/conversation/history/orchestration/confirmConversationDeletion';
import { useConversationLocalization } from '@/domains/conversation/ui/useConversationLocalization';
import { useWorkbenchStore } from '@/domains/workbench/store/workbenchStore';
import { registerConversationNeedsPort } from '@/shared/ports/conversationNeedsPort';
import { cancelConfirmDialog, confirmDialogState } from '@shared/composables/confirmDialog';
import { createConversationNeedsPort } from './createConversationNeedsPort';

const question = (conversation: string): WorkbenchNeed => ({
  kind: 'question', id: `q-${conversation}`, since: 1, conversation_id: conversation, run_id: `run-${conversation}`,
  tool_name: 'ask', title: '先做哪一版？', question_count: 1,
});
const approval = (conversation: string): WorkbenchNeed => ({
  kind: 'approval', id: `a-${conversation}`, since: 1, conversation_id: conversation, run_id: `run-${conversation}`,
  description: null, reason: null,
});
/** 被派对话提出、已由主控转交给用户的卡。 */
const forwarded = (from: string, lead: string): WorkbenchNeed => ({
  kind: 'decision', id: `d-${from}`, since: 1,
  card: {
    id: `d-${from}`, conversation_id: from, project_id: 'p1', run_id: `run-${from}`, created_at: 1,
    status: 'open', responsible: 'user', title: '定价页放几档', recommended_label: null,
    forward: { conversation_id: lead, forwarded_at: 2 },
  },
});
const review: WorkbenchNeed = {
  kind: 'task', id: 'row', since: 1, title: '核对打印样式', cause: 'review', note: null,
  document_node_id: 'table', record_id: 'row', revision: 1, deliverables: [],
};
const summary = (needs: WorkbenchNeed[]): WorkbenchSummary => ({
  generated_at: 1, since: 0, needs_user_count: needs.length, unavailable: [],
  projects: [{
    project_id: 'p1', name: '新版发布', last_active_at: 1, status: null, tasks: { state: 'no_table' }, progress: null,
    recent_output_count: 0, outputs: [], running: [], needs, notices: [],
  }],
});
const awaiting: ConversationActivity = {
  state: 'awaiting_answer', source: 'run_registry', run_id: 'r', run_status: 'awaiting_user', reason: null,
  updated_at: 1, pause: null, pending_approval_count: 0,
};

async function riskShown(request: Parameters<typeof confirmConversationDeletion>[0]): Promise<string> {
  const answer = confirmConversationDeletion(request, useConversationLocalization().conversationMessage);
  const { riskMessage } = confirmDialogState;
  cancelConfirmDialog();
  expect(await answer).toBe(false);
  return riskMessage;
}
const one = (conversationId: string) => ({ conversationId, title: '统筹新版' });

beforeEach(() => {
  setActivePinia(createPinia());
  registerMessageCatalogs(CONVERSATION_MESSAGE_CATALOG);
  useLocalizationStore().setCurrentLocale('zh-CN');
  registerConversationNeedsPort(createConversationNeedsPort());
});
afterEach(() => unregisterMessageCatalogOwner(CONVERSATION_MESSAGE_CATALOG.owner));

it('只数会跟着对话一起删的事，转交过的决策卡归提出它的对话，任务不算', async () => {
  useWorkbenchStore().applySummary(summary([question('lead'), approval('lead'), forwarded('child', 'lead'), review]));
  expect(await riskShown(one('lead'))).toContain('2 件');
  expect(await riskShown(one('child'))).toContain('1 件');
  expect(await riskShown({ conversationIds: ['lead', 'child', 'other'] })).toContain('3 件');
  expect(await riskShown(one('other'))).toBe('');
});

it('不属于任何项目的对话不在总览里，仍提醒它正停着等回答；项目内的对话不重复计', async () => {
  useWorkbenchStore().applySummary(summary([question('lead')]));
  useConversationActivityStore().replace({ conversations: [
    { conversation_id: 'loose', project_id: null, activity: awaiting },
    { conversation_id: 'lead', project_id: 'p1', activity: awaiting },
  ] });
  expect(await riskShown(one('loose'))).toContain('1 件');
  expect(await riskShown(one('lead'))).toContain('1 件');
});
