import { isDeepStrictEqual } from 'node:util';
import type Database from 'better-sqlite3';
import { z } from 'zod';
import { generateRuntimeEventId, type RoutedRuntimeEvent } from '@linnlabs/linnkit/contracts';
import type { PendingNotification } from '@linnlabs/linnkit/runtime-kernel';
import { HOST_NOTIFICATION_KIND, HostNotificationSummarySchema } from '@app/schemas';
import {
  CommandPermissionLevelSchema,
  CommandInternalDataAccessSchema,
} from '@app/schemas/commands';
import type {
  ConversationDeliveryInput,
  ConversationDeliveryState,
} from '../../../application/conversation-delivery/definitions/conversationDelivery';
import { permitsDelivery } from '../../../application/conversation-delivery/functions/permissionCeiling';
import type { RunDescriptor } from '../../../application/run-resumption';
import { notifyConversationDeliveriesChanged } from './conversationDeliverySignal';

export { subscribeConversationDeliveries } from './conversationDeliverySignal';

const origin = 'conversation-delivery';
const payload = z.object({
  id: z.string().min(1),
  conversationId: z.string().min(1),
  content: z.string().trim().min(1),
  source: z.enum(['decision_answer', 'delegation_message', 'delegation_result']),
  timing: z.enum(['next_step', 'when_idle', 'with_next_round']),
  summary: HostNotificationSummarySchema,
});
const row = payload.extend({
  eventId: z.string(),
  summary: z.string().transform(value => HostNotificationSummarySchema.parse(JSON.parse(value))),
  permission_level: CommandPermissionLevelSchema.nullable(),
  internal_data_access: CommandInternalDataAccessSchema.nullable(),
  /** 派单登记的时间；决策答复和结果提醒没有。 */
  dispatchedAt: z.number().nullable(),
}).transform(({ permission_level, internal_data_access, ...item }) => ({
  ...item,
  ceiling: permission_level && internal_data_access ? { permission_level, internal_data_access } : undefined,
}));
const selection = `SELECT d.id, d.conversation_id AS conversationId, d.event_id AS eventId, d.content,
  d.summary, d.source, d.timing, c.created_at AS dispatchedAt,
  COALESCE(c.permission_level, l.permission_level) AS permission_level,
  COALESCE(c.internal_data_access, l.internal_data_access) AS internal_data_access
  FROM conversation_deliveries d LEFT JOIN conversation_dispatches c ON c.delivery_id = d.id
  LEFT JOIN conversation_delivery_ceilings l ON l.delivery_id = d.id`;
const stateSchema = z.discriminatedUnion('state', [
  z.object({ state: z.literal('pending') }),
  z.object({ state: z.literal('cancelled') }),
  z.object({ state: z.literal('failed'), reason: z.string().min(1) }),
  z.object({ state: z.literal('delivered'), runId: z.string().min(1) }),
]);

export function createConversationDeliveryStore(db: Database.Database) {
  function batch(conversationId: string, includeFailed = false) {
    return row.array().parse(
      db
        .prepare(
          `${selection} WHERE d.conversation_id = ?
      AND (d.state = 'pending' OR (? AND d.state = 'failed')) ORDER BY d.ordinal`
        )
        .all(conversationId, Number(includeFailed))
    );
  }
  /** 状态写入都从这里过：送达与否会显示在别的模块里，漏报一次界面就停在旧状态。 */
  function update(sql: string, ...params: readonly unknown[]): number {
    const { changes } = db.prepare(`UPDATE conversation_deliveries SET ${sql}`).run(...params);
    if (changes > 0) notifyConversationDeliveriesChanged(db);
    return changes;
  }
  function cancelInTransaction(ids: readonly string[]) {
    update(
      `state='cancelled', failure=NULL
      WHERE id IN (SELECT value FROM json_each(?)) AND state IN ('pending','failed')`,
      JSON.stringify(ids)
    );
  }
  return {
    batch,
    cancelInTransaction,
    enqueueInTransaction(input: ConversationDeliveryInput) {
      if (!db.inTransaction)
        throw new Error('Conversation delivery requires the caller’s transaction.');
      const item = payload.parse(input);
      const existing = db.prepare(`${selection} WHERE d.id = ?`).get(item.id);
      if (existing) {
        if (!isDeepStrictEqual(payload.parse(row.parse(existing)), item))
          throw new Error('Delivery ID was reused with different input.');
        return;
      }
      db.prepare(
        `INSERT INTO conversation_deliveries (id,event_id,conversation_id,source,timing,content,summary)
        VALUES (?,?,?,?,?,?,?)`
      ).run(
        item.id,
        generateRuntimeEventId(),
        item.conversationId,
        item.source,
        item.timing,
        item.content,
        JSON.stringify(item.summary)
      );
      if (input.ceiling) {
        db.prepare(
          `INSERT INTO conversation_delivery_ceilings (delivery_id,permission_level,internal_data_access)
          VALUES (?,?,?)`
        ).run(item.id, input.ceiling.permission_level, input.ceiling.internal_data_access);
      }
    },
    read(ids: readonly string[]): ReadonlyMap<string, ConversationDeliveryState> {
      const items = db
        .prepare<[string], { id: string }>(
          `SELECT id,state,run_id AS runId,failure AS reason
        FROM conversation_deliveries WHERE id IN (SELECT value FROM json_each(?))`
        )
        .all(JSON.stringify(ids));
      return new Map(items.map(item => [item.id, stateSchema.parse(item)]));
    },
    pendingConversations() {
      return db
        .prepare<
          [],
          { id: string }
        >(`SELECT DISTINCT conversation_id AS id FROM conversation_deliveries WHERE state='pending'`)
        .all();
    },
    retry(scope?: { conversationId: string } | { deliveryId: string }) {
      const reset = `state='pending', failure=NULL WHERE state='failed'`;
      if (!scope) return update(reset);
      return 'deliveryId' in scope
        ? update(`${reset} AND id=?`, scope.deliveryId)
        : update(`${reset} AND conversation_id=?`, scope.conversationId);
    },
    fail(eventIds: readonly string[], reason: string) {
      update(
        `state='failed', failure=? WHERE state='pending' AND event_id IN (SELECT value FROM json_each(?))`,
        reason,
        JSON.stringify(eventIds)
      );
    },
    pending(descriptor: RunDescriptor, start: boolean): PendingNotification[] {
      // 专用工具入口与定时执行没有用户在原对话发话的语义，不接走其待办。
      if (descriptor.options?.scheduled_run || descriptor.options?.host_tool_call) return [];
      const ids = descriptor.deliveryEventIds;
      return batch(descriptor.conversationId, start && !ids)
        .filter(item => {
          if (start && ids && !ids.includes(item.eventId)) return false;
          if (!start && item.timing !== 'next_step') return false;
          return !item.ceiling || permitsDelivery(descriptor.commandPermission, item.ceiling);
        })
        .map(item => ({
          id: item.eventId,
          kind: HOST_NOTIFICATION_KIND,
          content: item.content,
          attrs: { origin, summary: item.summary },
        }));
    },
    markDeliveredInTransaction(event: RoutedRuntimeEvent) {
      if (
        event.type !== 'context_injection' ||
        event.fence_kind !== HOST_NOTIFICATION_KIND ||
        event.attrs?.origin !== origin
      )
        return;
      const changes = update(
        `state='delivered', run_id=?, delivered_at=?, failure=NULL
        WHERE event_id=? AND conversation_id=? AND state IN ('pending','failed')`,
        event.run_id,
        event.timestamp,
        event.id,
        event.conversation_id
      );
      if (changes !== 1)
        throw new Error(`Conversation delivery is no longer pending: ${event.id}`);
    },
  };
}
export type ConversationDeliveryStore = ReturnType<typeof createConversationDeliveryStore>;
