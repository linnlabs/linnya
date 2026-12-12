import type { RuntimeEvent } from '@linnlabs/linnkit/contracts';
import type { IEventStore, RuntimeEventReadRoutingScope } from '../event-store.interface';

export async function readEventHistory(
  store: Pick<IEventStore, 'readEvents'>,
  conversationId: string,
  fromRevision = 0,
  routingScope?: RuntimeEventReadRoutingScope,
): Promise<{ events: RuntimeEvent[]; revision: number }> {
  // cursor 是存储行号，revision 是指定范围内的事件数。只能在读完所有页后按 revision 截取。
  const events: RuntimeEvent[] = [];
  let cursor: number | undefined;
  while (true) {
    const page = await store.readEvents(conversationId, {
      direction: 'forward',
      limit: 500,
      ...(routingScope ? { routingScope } : {}),
      ...(cursor !== undefined ? { cursor } : {}),
    });
    events.push(...page.events);
    if (!page.hasMore) break;
    if (typeof page.nextCursor !== 'number') {
      throw new Error('[readEventHistory] has_more=true but next_cursor is missing');
    }
    cursor = page.nextCursor;
  }
  return { events: events.slice(fromRevision), revision: events.length };
}
