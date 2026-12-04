import type { ConversationArtifactsDeletionPort } from '../definitions/conversationArtifactsDeletionPort';
import { randomUUID } from 'node:crypto';

import {
  createConversationDirectoryCleanupJob,
  deriveConversationWorkDirectoryIdentity,
  type ConversationDirectoryCleanupJobPort,
  type ConversationDirectoryDeletionPort,
} from '../../../../../domains/conversation-files';
import type {
  ConversationCommandApprovalDeletionPort,
} from '../../../../../domains/commands';
import type {
  ConversationCleanupActivityPort,
} from '../definitions/conversationCleanupActivityPort';
import type { ConversationCommandCardSettlementDeletionPort } from '../definitions/conversationCommandCardSettlementDeletionPort';
import type {
  ConversationFactsDeletionPort,
} from '../definitions/conversationFactsDeletionPort';
import type {
  ConversationFactsPort,
} from '../definitions/conversationFactsPort';
import type {
  ConversationLifecycleGate,
} from '../definitions/conversationLifecycleGate';
import { startConversationDirectoryCleanupJob } from './executeConversationDirectoryCleanupJob';

/**
 * lifecycle gate 只保护“事实检查到 job 落盘”。job 成为持久 barrier 后必须立即释放 gate，
 * 否则删除期间排队的 admission 会在 job 完成后错过屏障并重建刚删除的对话。
 */
export async function requestConversationDeletion(input: {
  readonly conversationId: unknown;
  readonly gate: ConversationLifecycleGate;
  readonly jobs: ConversationDirectoryCleanupJobPort;
  readonly artifacts: ConversationArtifactsDeletionPort;
  readonly directories: ConversationDirectoryDeletionPort;
  readonly approvals: ConversationCommandApprovalDeletionPort;
  readonly commandCardSettlements: ConversationCommandCardSettlementDeletionPort;
  readonly activity: ConversationCleanupActivityPort;
  readonly facts: ConversationFactsPort;
  readonly factsDeletion: ConversationFactsDeletionPort;
  readonly createJobUuid?: () => string;
  readonly now?: () => number;
}): Promise<boolean> {
  const identity = deriveConversationWorkDirectoryIdentity(input.conversationId);
  const requested = createConversationDirectoryCleanupJob({
    jobId: `conversation_cleanup_${(input.createJobUuid ?? randomUUID)()}`,
    identity,
    operation: 'delete_conversation',
    requestedAt: (input.now ?? Date.now)(),
  });

  const execution = await input.gate.runExclusive({
    scope: {
      conversationId: identity.conversationId,
      operation: 'directory_cleanup_job',
    },
    run: async () => {
      const existing = await input.jobs.read(identity.conversationId);
      if (!existing && !await input.facts.exists(identity.conversationId)) {
        return null;
      }
      const begun = (await input.jobs.begin(requested)).job;
      // 与 admission 共用同一个 gate：job 先落盘，Commands tombstone 随后同步建立。
      // gate 释放后迟到审批已不能 claim start，但真正收树仍在 gate 外完成。
      return startConversationDirectoryCleanupJob(begun, input);
    },
  });
  if (!execution) {
    return false;
  }

  await execution.completion;
  return true;
}
