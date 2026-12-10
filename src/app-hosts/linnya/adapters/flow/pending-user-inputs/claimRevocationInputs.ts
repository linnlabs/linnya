import { RECORD_CLAIM_REVOCATION_INPUT_SOURCE } from '@app/schemas';
import { createUserInputEvent, type RuntimeEvent, type UserInputEvent } from '@linnlabs/linnkit/contracts';
import type { graph } from '@linnlabs/linnkit/runtime-kernel';

function formatClaimRevocationInput(event: UserInputEvent): UserInputEvent {
  return {
    ...event,
    content: `【界面操作通知】${event.content}`,
    raw_content: event.content,
    metadata: { ...event.metadata, input_source: RECORD_CLAIM_REVOCATION_INPUT_SOURCE },
  };
}

export function createClaimRevocationInput(conversationId: string, turnId: string, item: { id: string; notice: string }): UserInputEvent {
  return formatClaimRevocationInput(createUserInputEvent(item.id, conversationId, turnId, item.notice, { delivery: 'mid_run' }));
}

/** 与插话共用工具边界，收回通知的确认由同一 SQLite checkpoint 事务负责。 */
export function withClaimRevocationInputs(
  steers: graph.PendingUserInputPort | undefined,
  readNotices: () => readonly { id: string; notice: string }[],
): { port: graph.PendingUserInputPort; decorate: (event: RuntimeEvent) => RuntimeEvent } {
  const claimed = new Set<string>();
  const settle = (ids: readonly string[]) => ids.filter(id => !claimed.delete(id));
  return {
    port: {
      async claim() {
        const notices = readNotices();
        const inputs = (await steers?.claim()) ?? [];
        for (const notice of notices) claimed.add(notice.id);
        return [...inputs, ...notices.map(({ id, notice }) => ({ id, content: notice }))];
      },
      confirm: ids => {
        const steerIds = settle(ids);
        return steers?.confirm(steerIds);
      },
      release: ids => {
        const steerIds = settle(ids);
        return steers?.release(steerIds);
      },
    },
    decorate: event => event.type === 'user_input' && claimed.has(event.id) ? formatClaimRevocationInput(event) : event,
  };
}
