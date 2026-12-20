// @vitest-environment jsdom
import { createApp, nextTick } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import { createPersistedState } from 'pinia-plugin-persistedstate';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WorkbenchActivity, WorkbenchActivityQuery, WorkbenchSummary } from '@app/schemas/workbench';
import { getRendererPersistStorage } from '@/shared/persistence/rendererPersistStorage';
import { refreshWorkbench, startWorkbenchLifecycle } from '@/domains/workbench';
import { workbenchActivitySample } from '@/domains/workbench/testing/workbenchActivitySamples';
import { workbenchScenarios } from '@/domains/workbench/testing/workbenchScenarios';
import WorkbenchPage from './WorkbenchPage.vue';

const source = vi.hoisted(() => ({
  activity: vi.fn<(query: WorkbenchActivityQuery, signal: AbortSignal) => Promise<WorkbenchActivity>>(),
  summary: vi.fn<() => Promise<WorkbenchSummary>>(),
  publish: vi.fn<(stepOnly: boolean) => void>(),
  conversation: vi.fn(),
  document: vi.fn(),
}));
vi.mock('@/domains/workbench/adapters/workbenchClient', async importOriginal => ({
  ...await importOriginal<typeof import('@/domains/workbench/adapters/workbenchClient')>(),
  readWorkbenchSummary: source.summary,
  readWorkbenchActivity: source.activity,
  subscribeWorkbenchChanged: (listener: (stepOnly: boolean) => void) => {
    source.publish.mockImplementation(listener);
    return () => source.publish.mockReset();
  },
  readWorkbenchQuestion: async () => workbenchScenarios.questionDetail(),
}));
vi.mock('@/shared/ports/workspaceNavigationPort', () => ({
  getWorkspaceNavigationPort: () => ({ openConversation: source.conversation }),
}));
vi.mock('@plugin/renderer/documentReferences', () => ({
  readDocumentReference: async () => ({ nodeType: 'document' }),
}));
vi.mock('@/app/workflows/workspace-document-open/useWorkspaceDocumentOpen', () => ({
  useWorkspaceDocumentOpen: () => source.document,
}));

const now = new Date(2026, 11, 20, 18, 30).getTime();
const today = new Date(2026, 11, 20).getTime();
const yesterday = new Date(2026, 11, 19).getTime();
const activityTab = '[role=tab]:nth-child(3)';
const settings = '[data-testid=workbench-display]';
const previous = '[data-testid=activity-prev]';
const next = '[data-testid=activity-next]';
const problem = '[data-testid=activity-problem]';
const conversation = '[data-activity-conversation]';
const busy = workbenchScenarios.busy(now);
const sample = (query: WorkbenchActivityQuery, scenario = 'busy') => workbenchActivitySample(busy, query, scenario, now);
let pinia = createPinia();
let unmount: (() => void) | undefined;

function close(): void {
  unmount?.();
  unmount = undefined;
  document.body.replaceChildren();
}
function restart(): void {
  close();
  pinia = createPinia().use(createPersistedState());
  setActivePinia(pinia);
}
beforeEach(() => {
  // jsdom 不提供布局滚动，保留面板的真实键盘焦点行为。
  Object.defineProperty(Element.prototype, 'scrollIntoView', { configurable: true, value: () => undefined });
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(now);
  vi.resetAllMocks();
  source.summary.mockResolvedValue(busy);
  source.activity.mockImplementation(async query => sample(query));
  getRendererPersistStorage().removeItem('workbench-display');
  restart();
});
afterEach(() => {
  close();
  vi.useRealTimers();
});

function element(selector: string): HTMLElement {
  const target = document.querySelector<HTMLElement>(selector);
  if (!target) throw new Error(`未找到 ${selector}`);
  return target;
}
async function waitFor(selector: string): Promise<void> {
  await vi.waitFor(() => expect(document.querySelector(selector)).not.toBeNull(), { timeout: 10_000 });
}
async function click(selector: string): Promise<void> {
  const target = element(selector);
  target.dispatchEvent(new Event('pointerdown', { bubbles: true }));
  target.click();
  await nextTick();
  await nextTick();
}
async function open(returning = false): Promise<void> {
  const root = document.createElement('div');
  document.body.append(root);
  const app = createApp(WorkbenchPage, { scene: { returning } });
  app.use(pinia);
  app.mount(root);
  unmount = () => app.unmount();
  await waitFor(activityTab);
}

describe('总览工作记录', () => {
  it('只在本页读取，换步从汇总更新，运行变化才重读工作段', async () => {
    const stop = startWorkbenchLifecycle();
    try {
      await open();
      expect(source.activity).not.toHaveBeenCalled();
      await click(activityTab);
      expect(source.activity).toHaveBeenCalledTimes(1);
      expect(source.activity.mock.calls[0]?.[0].from).toBe(today);
      const changed = workbenchScenarios.busy(now);
      const step = changed.projects[0]?.running[0]?.step;
      if (!step) throw new Error('缺少当前步骤');
      step.description = '核对新一轮访谈记录';
      source.summary.mockResolvedValue(changed);
      source.publish(true);
      await vi.waitFor(() => expect(document.body.textContent).toContain(step.description));
      expect(source.activity).toHaveBeenCalledTimes(1);
      source.publish(false);
      await nextTick();
      expect(source.activity).toHaveBeenCalledTimes(2);
      await click('[role=tab]:first-child');
      source.publish(false);
      await nextTick();
      expect(source.activity).toHaveBeenCalledTimes(2);
    } finally {
      stop();
    }
  });

  it('快速切换时旧响应不能覆盖新日期，从对话返回恢复所选日期与滚动位置', async () => {
    await open();
    await click(activityTab);
    expect(element(next).hasAttribute('disabled')).toBe(true);
    let finish = () => {};
    source.activity.mockImplementationOnce(query => new Promise(resolve => {
      finish = () => resolve(sample(query));
    }));
    await click(previous);
    await click(previous);
    const selected = source.activity.mock.calls[2]?.[0].from;
    expect(selected).toBe(new Date(2026, 11, 18).getTime());
    expect(source.activity.mock.calls[1]?.[1].aborted).toBe(true);
    finish();
    await nextTick();
    await nextTick();
    expect(document.querySelector('[data-activity-conversation="history-2-0"]')).not.toBeNull();
    expect(document.querySelector('[data-activity-conversation="history-1-0"]')).toBeNull();
    await click(next);
    element('[data-testid=activity-scroll]').scrollTop = 64;
    await click('[data-activity-status]');
    expect(source.conversation).toHaveBeenCalledWith(expect.objectContaining({ conversationId: expect.stringContaining('history-1') }));
    close();
    await open(true);
    await waitFor(conversation);
    expect(element('[data-day]').dataset.day).toBe(String(yesterday));
    expect(element('[data-testid=activity-scroll]').scrollTop).toBe(64);
  });

  it('等待文字直接进入同一个提问的处理面板', async () => {
    await open();
    await click(activityTab);
    const key = 'project-launch:question:question-1';
    await click(`[data-activity-need="${key}"]`);
    expect(element('[role=tab]:first-child').getAttribute('aria-selected')).toBe('true');
    expect(element('[data-testid=workbench-need-panel]').dataset.needKey).toBe(key);
    expect(element('[data-testid=workbench-detail]').contains(document.activeElement)).toBe(true);
  });

  it('重读失败仅保留同一日期，切天失败不沿用前一天；重新读取后提示截断', async () => {
    await open();
    await click(activityTab);
    const first = element(conversation).dataset.activityConversation;
    source.activity.mockRejectedValueOnce(new Error('读取中断'));
    await refreshWorkbench();
    await waitFor(problem);
    expect(element(conversation).dataset.activityConversation).toBe(first);
    source.activity.mockRejectedValueOnce(new Error('读取中断'));
    await click(previous);
    expect(document.querySelector(conversation)).toBeNull();
    expect(document.querySelector('[data-testid=activity-empty]')).toBeNull();
    source.activity.mockImplementationOnce(async query => sample(query, 'truncated'));
    await click(`${problem} button`);
    await waitFor('[data-testid=activity-truncated]');
    expect(document.querySelector(problem)).toBeNull();
    expect(element('[data-day]').dataset.day).toBe(String(yesterday));
  });

  it('键盘聚焦工作段可以读到产出，关闭产出后提示与清单一起更新，不重新请求', async () => {
    await open();
    await click(activityTab);
    const bar = element('[data-activity-status="running"]');
    const output = sample({ from: today, to: new Date(2026, 11, 21).getTime() }).conversations[0]?.segments
      .find(item => item.outcome === 'running')?.outputs[0]?.title;
    if (!output) throw new Error('缺少运行中的产出');
    expect(bar.getAttribute('aria-label')).toContain(element(conversation).textContent);
    bar.focus();
    await waitFor('[data-testid=activity-detail]');
    expect(element('[data-testid=activity-detail]').textContent).toContain(output.split('.')[0]);
    await click(settings);
    await click('[data-field=outputs]');
    expect(source.activity).toHaveBeenCalledTimes(1);
    await click('[data-view=log]');
    expect(document.querySelector('[data-activity-output]')).toBeNull();
  });

  it('隔夜回到窗口时立刻换成新的一天', async () => {
    await open();
    await click(activityTab);
    const tomorrow = new Date(2026, 11, 21);
    vi.setSystemTime(tomorrow.getTime() + 8 * 60 * 60 * 1000);
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.waitFor(() => expect(element('[data-day]').dataset.day).toBe(String(tomorrow.getTime())));
    expect(source.activity.mock.lastCall?.[0].from).toBe(tomorrow.getTime());
  });

  it('审批和产出缺失不显示确定总数，仍保留确认过的工作与提问', async () => {
    const partial = workbenchScenarios.partial(now);
    source.summary.mockResolvedValue(partial);
    source.activity.mockImplementation(async query => workbenchActivitySample(partial, query, 'partial', now));
    await open();
    await click(activityTab);
    expect(document.querySelectorAll(problem)).toHaveLength(1);
    expect(document.querySelector('[data-testid=activity-totals]')).toBeNull();
    expect(document.querySelector('[data-activity-need]')).not.toBeNull();
    expect(document.querySelector('[data-activity-status="running"]')).toBeNull();
    expect(document.querySelector('[data-testid=activity-empty]')).toBeNull();
    await click(settings);
    await click('[data-view=log]');
    await waitFor('[data-testid=activity-log]');
    expect(document.querySelector('[data-testid=activity-log] h2')?.childElementCount).toBe(0);
  });

  it('向前扩展清单失败时仍能查看已读取的一周，重试补齐更早的记录', async () => {
    await open();
    await click(activityTab);
    await click(settings);
    await click('[data-view=log]');
    const firstWeek = document.querySelectorAll(conversation).length;
    source.activity.mockRejectedValueOnce(new Error('读取中断'));
    await click('[data-testid=activity-earlier]');
    await waitFor(problem);
    expect(document.querySelectorAll(conversation)).toHaveLength(firstWeek);
    await click(`${problem} button`);
    await waitFor('[data-activity-conversation="history-8-0"]');
    expect(document.querySelector(problem)).toBeNull();
  });

  it('切为清单可打开产出并按周前推至 28 天，重启后沿用启动页、视图和显示项', async () => {
    await open();
    await click(activityTab);
    await click(settings);
    await click('[data-view=log]');
    const output = '[data-activity-output]';
    const documentId = element(output).dataset.activityOutput;
    const data = sample({ from: today, to: new Date(2026, 11, 21).getTime() });
    const owner = data.conversations.find(item => item.segments.some(part =>
      part.outputs.some(doc => doc.document_node_id === documentId)));
    await click(output);
    expect(source.document).toHaveBeenCalledWith(expect.objectContaining({ documentId }), owner?.project_id);
    const earlier = '[data-testid=activity-earlier]';
    for (const days of [7, 14, 21, 28]) {
      if (days > 7) await click(earlier);
      const query = source.activity.mock.calls[source.activity.mock.calls.length - 1]?.[0];
      expect(query?.from).toBe(new Date(2026, 11, 21 - days).getTime());
    }
    expect(document.querySelector(earlier)).toBeNull();
    await click(settings);
    await click('[data-field=outputs]');
    await click('[data-field=ended]');
    await click('[data-setting=start] button');
    const id = element('[data-setting=start] button').getAttribute('aria-controls');
    const option = `[id="${id}"] [role=option]:nth-child(3)`;
    await waitFor(option);
    await click(option);
    restart();
    await open();
    await waitFor('[data-testid=activity-log]');
    expect(document.querySelector(output)).toBeNull();
    expect(document.querySelector('[data-activity-conversation=done-0]')).toBeNull();
    expect(document.querySelector('[data-activity-conversation=conversation-interview]')).not.toBeNull();
    await click(settings);
    await click('[data-testid=workbench-display-reset]');
    await waitFor('[data-testid=activity-timeline]');
    expect(document.querySelector('[data-activity-conversation=done-0]')).not.toBeNull();
  });
});
