// @vitest-environment jsdom

import { createPinia } from 'pinia';
import { createApp, nextTick, type App } from 'vue';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { WorkbenchBatch, WorkbenchBatchReply, WorkbenchBatchResult } from '@app/schemas/workbench-batch';
import { useNotificationStore } from '@/app/notification';
import { startWorkbenchLifecycle, WorkbenchHttpError } from '@/domains/workbench';
import { workbenchBatchSample } from '@/domains/workbench/testing/workbenchBatchSamples';
import WorkbenchBatchConfirmation from './WorkbenchBatchConfirmation.vue';

const client = vi.hoisted(() => ({
  batch: vi.fn<() => Promise<WorkbenchBatch | null>>(),
  reply: vi.fn<(id: string, reply: WorkbenchBatchReply) => Promise<WorkbenchBatchResult>>(),
  changed: { notify: (_stepOnly: boolean): void => undefined },
}));
vi.mock('@/domains/workbench/adapters/workbenchClient', async importOriginal => ({
  ...await importOriginal<typeof import('@/domains/workbench/adapters/workbenchClient')>(),
  readWorkbenchSummary: async () => { throw new Error('这里不关心汇总'); },
  readWorkbenchBatch: client.batch,
  replyWorkbenchBatch: client.reply,
  subscribeWorkbenchChanged: (listener: (stepOnly: boolean) => void) => {
    client.changed.notify = listener;
    return () => undefined;
  },
}));

let app: App;
let stop: () => void;
const settle = () => vi.dynamicImportSettled().then(() => new Promise(resolve => setTimeout(resolve))).then(() => nextTick());
const dialog = () => document.querySelector('[data-testid="workbench-batch"]');
const notices = () => useNotificationStore().visible.map(item => item.message).join();
const confirm = () => document.querySelector<HTMLButtonElement>('[data-testid="workbench-batch-confirm"]');
async function serve(batch: WorkbenchBatch | null): Promise<void> {
  client.batch.mockResolvedValue(batch);
  client.changed.notify(false);
  await settle();
}

beforeEach(async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  client.batch.mockReset().mockResolvedValue(null);
  client.reply.mockReset();
  const pinia = createPinia();
  app = createApp(WorkbenchBatchConfirmation).use(pinia);
  app.mount(document.body.appendChild(document.createElement('div')));
  stop = startWorkbenchLifecycle();
  await settle();
});
afterEach(() => {
  stop();
  app.unmount();
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

it('清单出现后去掉一件再确认，只提交留下的；中途变化的那件如实说明没有处理', async () => {
  expect(dialog()).toBeNull();
  await serve(workbenchBatchSample(1));
  expect(dialog()?.textContent).toContain('核对竞品免费额度');
  expect(dialog()?.textContent).toContain('第二轮用户访谈提纲分组方式');
  document.querySelector<HTMLInputElement>('[data-testid="workbench-batch"] input[type="checkbox"]')?.click();
  await settle();
  // 清单等待期间总览因别的事重读，已去掉的那件不会又勾上。
  await serve(workbenchBatchSample(1));

  client.reply.mockImplementation(async (_id, reply) => {
    client.batch.mockResolvedValue(null);
    return { results: (reply.item_ids ?? []).map((id, index) => ({ id, outcome: index === 0 ? 'changed' : 'done' })) };
  });
  confirm()?.click();
  await settle();
  expect(client.reply).toHaveBeenCalledExactlyOnceWith('batch-1', { item_ids: ['task-agenda', 'dec-price', 'task-report'] });
  expect(notices()).toContain('已处理 2 件');
});

it('提交失败时清单留在原处可以重试；请求方停止后清单撤下，此时确认不会执行任何一件', async () => {
  await serve(workbenchBatchSample(1));
  client.reply.mockRejectedValueOnce(new Error('offline'));
  confirm()?.click();
  await settle();
  expect(document.querySelector('[role="alert"]')?.textContent).toContain('没有完成');

  client.reply.mockImplementationOnce(async () => {
    client.batch.mockResolvedValue(null);
    throw new WorkbenchHttpError(409, '/batch', 'workbench.batch_closed');
  });
  confirm()?.click();
  await settle();
  expect(notices()).toContain('没有处理任何一件');
});
