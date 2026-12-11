// @vitest-environment jsdom
import { createApp, h, ref } from 'vue';
import { expect, it, vi } from 'vitest';
import type {
  BaseAgentGroupSummary,
  BaseAgentReviewPort,
} from '../../../../shared/features/agentReview/messages';
import { useBaseAgentReview } from './useBaseAgentReview';

it('discovers a review group from committed CLI record notifications without reopening the table', async () => {
  const revision = ref(0);
  let summaries: BaseAgentGroupSummary[] = [];
  const list = vi.fn(async () => summaries);
  const page = vi.fn(async () => ({ records: [], visibleRowIds: [] }));
  const port: BaseAgentReviewPort = {
    list,
    page,
    rows: async () => [],
    update: async () => true,
    subscribe: () => () => {},
  };
  const container = document.createElement('div');
  const app = createApp({
    setup() {
      const review = useBaseAgentReview({
        containerId: () => 'table',
        port: () => port,
        recordRevision: () => revision.value,
        view: () => ({ query: { containerId: 'table', sorts: [] }, columns: [] }),
        reveal: async () => 'unavailable',
      });
      return () => h('p', review.active.value?.counts.added ?? '无待审记录');
    },
  });
  app.mount(container);
  try {
    await vi.waitFor(() => expect(list).toHaveBeenCalledTimes(1));
    expect(container.textContent).toBe('无待审记录');
    summaries = [
      {
        id: 'cli-review',
        conversationId: 'conversation',
        runIds: ['run'],
        lastWriteAt: 1,
        version: 1,
        counts: { added: 205, updated: 0, deleted: 0, cells: 0 },
      },
    ];
    revision.value++;
    await vi.waitFor(() => expect(container.textContent).toBe('205'));
    expect(page).toHaveBeenCalledWith('table', 'cli-review', 0, expect.anything());
  } finally {
    app.unmount();
  }
});
