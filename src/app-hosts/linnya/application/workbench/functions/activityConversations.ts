import { toReadModelAgentId } from '@app/schemas/conversation/selected-agent';
import type { WorkbenchActivity, WorkbenchActivitySegment } from '@app/schemas/workbench';
import type { RunOutputEntry } from 'src/domains/action-ledger';
import type { ActivitySegment } from '../definitions/workbenchPorts';

type Conversation = WorkbenchActivity['conversations'][number];
type Output = WorkbenchActivitySegment['outputs'][number];

/** 段和账都从新到旧。每笔只归一次，前后两段恰好在同一毫秒交接时，归刚开始的那段。 */
export function activityOutputReader(entries: readonly RunOutputEntry[], now: number) {
  const byRun = new Map<string, RunOutputEntry[]>();
  // 账本按根运行、时间升序读取，组内从末尾取出就能和最近的段对齐。
  for (const entry of entries) {
    const group = byRun.get(entry.rootRunId) ?? [];
    group.push(entry);
    byRun.set(entry.rootRunId, group);
  }
  return (segment: ActivitySegment): RunOutputEntry[] => {
    const group = byRun.get(segment.identity.runId);
    const matched: RunOutputEntry[] = [];
    while (group?.length) {
      const entry = group[group.length - 1];
      if (entry.at < segment.startedAt) break;
      group.pop();
      if (entry.at <= (segment.endedAt ?? now) && entry.projectId === segment.identity.projectId) matched.push(entry);
    }
    return matched;
  };
}

function segmentOutputs(entries: readonly RunOutputEntry[]): Output[] {
  const documents = new Map<string, Output>();
  for (const entry of entries) {
    if (entry.action === 'created' || !documents.has(entry.documentId)) {
      documents.set(entry.documentId, {
        document_node_id: entry.documentId, title: entry.title, document_type: entry.documentType, action: entry.action,
      });
    }
  }
  return [...documents.values()];
}

export function activityConversations(
  segments: readonly ActivitySegment[], entries: readonly RunOutputEntry[], now: number,
): Conversation[] {
  const takeEntries = activityOutputReader(entries, now);
  const conversations = new Map<string, Conversation>();
  for (const segment of segments) {
    const { conversationId, projectId, agentId, title, runId } = segment.identity;
    let conversation = conversations.get(conversationId);
    if (!conversation) {
      conversation = {
        project_id: projectId, conversation_id: conversationId, conversation_title: title.trim() || null,
        agent_id: toReadModelAgentId(agentId), segments: [],
      };
      conversations.set(conversationId, conversation);
    }
    conversation.segments.push({
      run_id: runId, started_at: segment.startedAt, ended_at: segment.endedAt, outcome: segment.outcome,
      outputs: segmentOutputs(takeEntries(segment)),
    });
  }
  for (const conversation of conversations.values()) conversation.segments.sort((a, b) => a.started_at - b.started_at);
  return [...conversations.values()];
}
