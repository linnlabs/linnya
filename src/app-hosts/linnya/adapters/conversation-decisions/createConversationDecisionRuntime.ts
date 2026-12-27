import type Database from 'better-sqlite3';
import {
  createConversationDecisions, type ConversationDecisionCollaborators, type ConversationDecisions,
} from '../../application/conversation-decisions';
import type { ConversationWorkDirectoryAdmissionPort } from '../../application/conversation-lifecycle';
import type { PhysicalFileReaderPort } from '../../application/file-read';
import { createSqliteConversationDecisions, notifyConversationDecisionsChanged } from '../persistence/conversation-decisions';
import { createDecisionMaterialReader } from './createDecisionMaterials';

/** 生产装配：同一个数据库连接同时承担卡片、答复与送达登记，三者才能在一个事务里成立。 */
export function createConversationDecisionRuntime(input: {
  readonly db: Database.Database;
  readonly admission: ConversationWorkDirectoryAdmissionPort;
  readonly fileReader: PhysicalFileReaderPort;
  readonly collaborators: ConversationDecisionCollaborators;
}): ConversationDecisions {
  return createConversationDecisions({
    ...input.collaborators,
    store: createSqliteConversationDecisions(input.db),
    materials: createDecisionMaterialReader(input),
    onChanged: () => notifyConversationDecisionsChanged(input.db),
  });
}
