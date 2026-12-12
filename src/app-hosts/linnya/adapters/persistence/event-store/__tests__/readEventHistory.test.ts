/**
 * @file src/app-hosts/linnya/adapters/persistence/event-store/__tests__/readEventHistory.test.ts
 * @description readEventHistory 分页读取回归测试
 *
 * 中文备注（根因）：
 * - deep_research 等多阶段任务会在单步内产生大量 RuntimeEvent；
 * - 如果历史读取只取固定数量的“旧事件”，会导致 Runner 读不到最新的共享状态快照事件，
 *   从而触发“初始化空快照”并覆盖最新快照，表现为“共享面板突然变空”。
 *
 * 该测试确保：readEventHistory 会分页读全，并且保留 fromRevision 的语义。
 */
import { describe, expect, it } from 'vitest';
import type {
  IEventStore,
  ReadRuntimeEventsOptions,
} from '../event-store.interface';
import { readEventHistory } from '../functions/readEventHistory';
import {
  routeRuntimeEvent,
  type RoutedRuntimeEvent,
  type RuntimeEvent,
} from '@linnlabs/linnkit/contracts';

class FakeEventStore implements Pick<IEventStore, 'readEvents'> {
  private readonly eventsByConversation = new Map<string, RoutedRuntimeEvent[]>();

  seed(conversationId: string, events: RuntimeEvent[]): void {
    this.eventsByConversation.set(
      conversationId,
      events.map(event => routeRuntimeEvent(event, {
        run_id: event.turn_id,
        lane: 'foreground',
        visibility: 'conversation',
      })),
    );
  }

  async readEvents(
    conversationId: string,
    options?: ReadRuntimeEventsOptions,
  ): Promise<{ events: RoutedRuntimeEvent[]; nextCursor?: number; hasMore: boolean }> {
    const excluded = new Set(options?.excludeTypes ?? []);
    const all = (this.eventsByConversation.get(conversationId) ?? [])
      .filter(event => !excluded.has(event.type));
    const limit = typeof options?.limit === 'number' && options.limit > 0 ? options.limit : 50;

    // 中文备注：cursor 是“events.rowid”的抽象；这里用数组下标+1 近似模拟 rowid 单调递增。
    const cursor = typeof options?.cursor === 'number' && options.cursor >= 0 ? options.cursor : 0;
    const startIdx = cursor;
    const page = all.slice(startIdx, startIdx + limit);
    const nextCursor = startIdx + page.length;
    const hasMore = nextCursor < all.length;

    return { events: page, nextCursor: hasMore ? nextCursor : undefined, hasMore };
  }
}

function buildEvents(n: number, conversationId: string): RuntimeEvent[] {
  const events: RuntimeEvent[] = [];
  for (let i = 0; i < n; i += 1) {
    events.push({
      type: 'thought',
      id: `evt_${i}`,
      conversation_id: conversationId,
      turn_id: `turn_${Math.floor(i / 10)}`,
      timestamp: 1000 + i,
      version: 1,
      content: `c_${i}`,
      is_complete: true,
    });
  }
  return events;
}

describe('readEventHistory', () => {
  it('应分页读取全量 events，并保持 revision / fromRevision 语义', async () => {
    const conversationId = 'conv_readFrom_pagination';
    const total = 1201;
    const store = new FakeEventStore();
    store.seed(conversationId, buildEvents(total, conversationId));

    const all = await readEventHistory(store, conversationId, 0);
    expect(all.revision).toBe(total);
    expect(all.events.length).toBe(total);
    expect(all.events[0]?.id).toBe('evt_0');
    expect(all.events[total - 1]?.id).toBe(`evt_${total - 1}`);

    const from = 1000;
    const sliced = await readEventHistory(store, conversationId, from);
    expect(sliced.revision).toBe(total);
    expect(sliced.events.length).toBe(total - from);
    expect(sliced.events[0]?.id).toBe(`evt_${from}`);
    expect(sliced.events[sliced.events.length - 1]?.id).toBe(`evt_${total - 1}`);
  });
});
