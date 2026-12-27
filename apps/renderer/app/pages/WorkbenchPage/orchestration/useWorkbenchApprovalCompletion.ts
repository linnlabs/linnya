import { watch } from 'vue';
import type { CommandApprovalRequestId } from '@app/schemas/commands';
import { useCommandApprovalProjectionStore } from '@/domains/conversation/features/command-approval';

/** 审批结果可能晚于面板卸载。只在同一审批页的后续快照里核对本页提交的请求。 */
export function useWorkbenchApprovalCompletion() {
  const approvals = useCommandApprovalProjectionStore();
  const submitted = new Map<CommandApprovalRequestId, () => void>();
  watch(() => approvals.snapshot, (snapshot, previous) => {
    if (!snapshot || snapshot.page_ticket !== previous?.page_ticket) {
      submitted.clear();
      return;
    }
    for (const [id, complete] of submitted) {
      if (snapshot.pending.some(item => item.approval_request_id === id)) continue;
      submitted.delete(id);
      complete();
    }
  });
  return (id: CommandApprovalRequestId, complete: () => void): void => {
    submitted.set(id, complete);
  };
}
