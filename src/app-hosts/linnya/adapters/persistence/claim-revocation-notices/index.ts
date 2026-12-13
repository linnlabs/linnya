import type Database from 'better-sqlite3';
import { generateRuntimeEventId, RunIdSchema, type RoutedRuntimeEvent, type RunId } from '@linnlabs/linnkit/contracts';
import type { PendingNotification } from '@linnlabs/linnkit/runtime-kernel';
import { HOST_NOTIFICATION_KIND, HostNotificationAttrsSchema, type HostNotificationSummary } from '@app/schemas';
import { z } from 'zod';

const noticeOrigin = 'record-claim-revocation';
// 通知可能跨重启等待送达。正文与撤回时的摘要始终作为同一份载荷保存。
const storedNotice = z.strictObject({ content: z.string().min(1), attrs: HostNotificationAttrsSchema });

interface PendingNotice {
  id: string;
  notice: string;
  stopRunId: string | null;
}

export function createClaimRevocationNoticeStore(db: Database.Database) {
  return {
    enqueue(input: { conversationId: string; recordId: string; revision: number; notice: string; summary: HostNotificationSummary; stopRunId: RunId | null }) {
      const id = generateRuntimeEventId();
      const payload = storedNotice.parse({
        content: input.notice,
        attrs: { origin: noticeOrigin, summary: input.summary },
      });
      // 删除对话后，记录上的领取可能还在。仍可收回，但已没有接收通知的对话。
      const result = db.prepare(`INSERT INTO conversation_claim_revocation_notices
        (event_id, conversation_id, record_id, record_revision, notice, stop_run_id)
        SELECT ?, conversation_id, ?, ?, ?, ? FROM conversations WHERE conversation_id = ?`)
        .run(id, input.recordId, input.revision, JSON.stringify(payload), input.stopRunId, input.conversationId);
      return result.changes === 1 ? id : undefined;
    },
    pending(conversationId: string, runId: RunId): PendingNotification[] {
      const notices = db.prepare<[string], PendingNotice>(`SELECT event_id AS id, notice, stop_run_id AS stopRunId
        FROM conversation_claim_revocation_notices
        WHERE conversation_id = ? AND delivered_at IS NULL ORDER BY ordinal`).all(conversationId);
      // 如果本轮要停，整批未送达的通知都交给下一轮，避免后到的通知越过前一条。
      if (notices.some(notice => notice.stopRunId === runId)) return [];
      return notices.map(({ id, notice }) => ({
        id, kind: HOST_NOTIFICATION_KIND, ...storedNotice.parse(JSON.parse(notice)),
      }));
    },
    stopTarget(id: string) {
      const row = db.prepare<[string], { conversationId: string; runId: string }>(`SELECT
        conversation_id AS conversationId, stop_run_id AS runId FROM conversation_claim_revocation_notices
        WHERE event_id = ? AND stop_run_id IS NOT NULL`).get(id);
      return row && { conversationId: row.conversationId, runId: RunIdSchema.parse(row.runId) };
    },
    markDeliveredInTransaction(event: RoutedRuntimeEvent) {
      if (event.type !== 'context_injection' || event.fence_kind !== HOST_NOTIFICATION_KIND || event.attrs?.origin !== noticeOrigin) return;
      const { changes } = db.prepare(`UPDATE conversation_claim_revocation_notices SET delivered_at = ?
        WHERE event_id = ? AND conversation_id = ? AND delivered_at IS NULL`)
        .run(event.timestamp, event.id, event.conversation_id);
      if (changes !== 1) throw new Error(`Claim revocation notice is no longer pending: ${event.id}`);
    },
  };
}

export type ClaimRevocationNoticeStore = ReturnType<typeof createClaimRevocationNoticeStore>;
