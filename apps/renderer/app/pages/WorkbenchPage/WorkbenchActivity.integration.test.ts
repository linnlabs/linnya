// @vitest-environment jsdom
import { createApp, nextTick } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import { createPersistedState } from 'pinia-plugin-persistedstate';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  WorkbenchActivity, WorkbenchActivityQuery, WorkbenchActivityTotals, WorkbenchActivityTotalsQuery, WorkbenchHandledPage,
  WorkbenchSummary,
} from '@app/schemas/workbench';
import { getRendererPersistStorage } from '@/shared/persistence/rendererPersistStorage';
import { refreshWorkbench, startWorkbenchLifecycle } from '@/domains/workbench';
import { workbenchActivitySample, workbenchActivityTotalsSample } from '@/domains/workbench/testing/workbenchActivitySamples';
import { workbenchHandledSample } from '@/domains/workbench/testing/workbenchHandledSamples';
import { workbenchScenarios } from '@/domains/workbench/testing/workbenchScenarios';
import WorkbenchPage from './WorkbenchPage.vue';

const source = vi.hoisted(() => ({
  activity: vi.fn<(query: WorkbenchActivityQuery, signal: AbortSignal) => Promise<WorkbenchActivity>>(),
  totals: vi.fn<(query: WorkbenchActivityTotalsQuery, signal: AbortSignal) => Promise<WorkbenchActivityTotals>>(),
  handled: vi.fn<(before: number | null, signal: AbortSignal) => Promise<WorkbenchHandledPage>>(),
  summary: vi.fn<() => Promise<WorkbenchSummary>>(),
  publish: vi.fn<(stepOnly: boolean) => void>(),
  conversation: vi.fn(),
  document: vi.fn(),
}));
vi.mock('@/domains/workbench/adapters/workbenchClient', async importOriginal => ({
  ...await importOriginal<typeof import('@/domains/workbench/adapters/workbenchClient')>(),
  readWorkbenchSummary: source.summary,
  readWorkbenchActivity: source.activity,
  readWorkbenchActivityTotals: source.totals,
  readWorkbenchHandled: source.handled,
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
const day = (month: number, date: number, year = 2026) => new Date(year, month - 1, date).getTime();
const activityTab = '[role=tab]:nth-child(4)';
const settings = '[data-testid=workbench-display]';
const previous = '[data-testid=activity-prev]';
const next = '[data-testid=activity-next]';
const problem = '[data-testid=activity-problem]';
const conversation = '[data-activity-conversation]';
const busy = workbenchScenarios.busy(now);
const sample = (query: WorkbenchActivityQuery, scenario = 'busy') => workbenchActivitySample(busy, query, scenario, now);
/** jsdom 没有布局，列表末尾有没有滚进视野由用例决定。 */
const tails = new Set<() => void>();
class TailObserver {
  private readonly reach: () => void;
  constructor(callback: (entries: readonly { readonly isIntersecting: boolean }[]) => void) {
    this.reach = () => callback([{ isIntersecting: true }]);
  }
  observe(): void { tails.add(this.reach); }
  disconnect(): void { tails.delete(this.reach); }
}
async function reachTail(): Promise<void> {
  await vi.waitFor(() => expect(tails.size).toBe(1));
  for (const reach of tails) reach();
  await nextTick();
}
class ContentObserver {
  private observer: MutationObserver | undefined;
  private readonly grow: (entries: readonly { readonly contentRect: DOMRect }[]) => void;
  constructor(grow: ContentObserver['grow']) { this.grow = grow; }
  observe(content: Element): void {
    this.observer = new MutationObserver(() => this.grow([{ contentRect: content.getBoundingClientRect() }]));
    this.observer.observe(content, { childList: true, subtree: true });
  }
  disconnect(): void { this.observer?.disconnect(); }
}
/** 按行数算内容高度，滚动位置和浏览器一样最多到底部。 */
function limitScroll(row: string): void {
  const tops = new WeakMap<Element, number>();
  vi.stubGlobal('ResizeObserver', ContentObserver);
  vi.spyOn(Element.prototype, 'scrollTop', 'get').mockImplementation(function read(this: Element) { return tops.get(this) ?? 0; });
  vi.spyOn(Element.prototype, 'scrollTop', 'set').mockImplementation(function write(this: Element, top) {
    tops.set(this, Math.min(top, this.querySelectorAll(row).length * 20));
  });
}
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
  vi.stubGlobal('IntersectionObserver', TailObserver);
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(now);
  vi.resetAllMocks();
  source.summary.mockResolvedValue(busy);
  source.activity.mockImplementation(async query => sample(query));
  source.totals.mockImplementation(async query => workbenchActivityTotalsSample(busy, query, 'busy', now));
  source.handled.mockImplementation(async before => workbenchHandledSample(busy, before, 'busy', now));
  getRendererPersistStorage().removeItem('workbench-display');
  restart();
});
afterEach(() => {
  close();
  tails.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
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

  it('清单读失败时保留已读的几天，重试后跳过没有工作的日子，一直读到最早一次', async () => {
    await open();
    await click(activityTab);
    await click(settings);
    await click('[data-view=log]');
    const firstWeek = document.querySelectorAll(conversation).length;
    source.activity.mockRejectedValueOnce(new Error('读取中断'));
    await reachTail();
    await waitFor(problem);
    expect(document.querySelectorAll(conversation)).toHaveLength(firstWeek);
    // 出错后不再自己接着读，等用户重试。只看没结束的工作时用不到更早的几天，提示一并撤掉。
    expect(tails.size).toBe(0);
    const ended = '[data-field=ended]';
    await click(ended);
    expect(document.querySelector(problem)).toBeNull();
    source.activity.mockRejectedValueOnce(new Error('读取中断'));
    await click(ended);
    await reachTail();
    await waitFor(problem);
    await click(`${problem} button`);
    await waitFor('[data-activity-conversation="history-8-0"]');
    expect(document.querySelector(problem)).toBeNull();
    const older = () => source.activity.mock.calls.map(([query]) => query.from);
    for (let read = older().length; tails.size; read += 1) {
      await reachTail();
      await vi.waitFor(() => expect(older().length).toBeGreaterThan(read));
      await nextTick();
      await nextTick();
    }
    const whole = sample({ from: day(1, 1, 2025), to: day(12, 21) });
    const days = new Set(whole.conversations.flatMap(item => item.segments)
      .flatMap(item => [item.started_at, item.ended_at ?? now]).map(at => new Date(at).toDateString()));
    expect(document.querySelectorAll('[data-testid=activity-log] section')).toHaveLength(days.size);
    // 整个月没有工作时一步跨过去，不逐周空读。
    expect(older().some(from => from > day(7, 24) && from < day(8, 16))).toBe(false);
    expect(document.querySelector('[data-testid=activity-empty]')).toBeNull();
  });

  it('从清单深处打开对话再返回，接着往前读到原处为止', async () => {
    await open();
    await click(activityTab);
    await click(settings);
    await click('[data-view=log]');
    await reachTail();
    await waitFor('[data-activity-conversation="history-8-0"]');
    await reachTail();
    await waitFor('[data-activity-conversation="history-17-0"]');
    const top = (document.querySelectorAll(conversation).length - 1) * 20;
    element('[data-testid=activity-scroll]').scrollTop = top;
    await click('[data-activity-conversation="history-17-0"]');
    expect(source.conversation).toHaveBeenCalledOnce();
    close();
    limitScroll(conversation);
    await open(true);
    await waitFor(conversation);
    // 第一段不够高，停在底部，末尾哨兵因此进入视野。
    expect(element('[data-testid=activity-scroll]').scrollTop).toBeLessThan(top);
    await reachTail();
    await waitFor('[data-activity-conversation="history-8-0"]');
    await reachTail();
    await vi.waitFor(() => expect(element('[data-testid=activity-scroll]').scrollTop).toBe(top));
    expect(document.querySelector('[data-activity-conversation="history-17-0"]')).not.toBeNull();
  });

  it('切为清单可打开产出，重启后沿用启动页、视图和显示项', async () => {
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
    await click(settings);
    await click('[data-field=outputs]');
    await click('[data-field=ended]');
    await click('[data-setting=start] button');
    const id = element('[data-setting=start] button').getAttribute('aria-controls');
    const option = `[id="${id}"] [role=option]:nth-child(4)`;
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

const project = '[data-range-project="project-launch"]';
const shown = () => source.totals.mock.lastCall?.[0];

describe('工作记录的长范围', () => {
  async function openScale(scale: 'week' | 'month' | 'year'): Promise<void> {
    await click(`[data-scale=${scale}]`);
    await waitFor(project);
  }

  it('周、月、年先看到今天为止的一段，往前翻落在整段上，翻回来继续跟着今天', async () => {
    await open();
    await click(activityTab);
    await openScale('week');
    expect(shown()).toMatchObject({ from: day(12, 14), to: day(12, 21), bucket: 'three_hours' });
    await openScale('month');
    expect(shown()).toMatchObject({ from: day(11, 21), to: day(12, 21), bucket: 'day' });
    expect(element(next).hasAttribute('disabled')).toBe(true);
    await click(previous);
    expect(shown()).toMatchObject({ from: day(11, 1), to: day(12, 1) });
    await click(next);
    expect(shown()).toMatchObject({ from: day(11, 21), to: day(12, 21) });
    expect(document.querySelector('[data-testid=activity-today]')).toBeNull();
    await openScale('year');
    expect(shown()).toMatchObject({ from: day(12, 15, 2025), to: day(12, 21), bucket: 'week' });
    await click(previous);
    expect(shown()).toMatchObject({ from: day(1, 1, 2025), to: day(1, 1) });
    // 更早没有工作，不能再往前翻。
    await vi.waitFor(() => expect(element(previous).hasAttribute('disabled')).toBe(true));
    // 选过的长短下次打开还在。
    restart();
    await open();
    await click(activityTab);
    await waitFor(project);
    expect(shown()?.bucket).toBe('week');
  });

  it('从一年点进一周、再点进一天，格子里的工作和当天的时间线对得上', async () => {
    await open();
    await click(activityTab);
    await openScale('year');
    const range = workbenchActivityTotalsSample(busy, { from: day(12, 15, 2025), to: day(12, 21), bucket: 'week' }, 'busy', now);
    const cell = range.rows.find(row => row.id === 'project-launch')?.cells[0];
    const week = range.edges[cell?.index ?? -1];
    if (!cell || week === undefined) throw new Error('样例缺少一年前的工作');
    await click(`${project} [data-activity-cell="${cell.index}"]`);
    await vi.waitFor(() => expect(shown()).toMatchObject({ from: week, bucket: 'three_hours' }));
    await waitFor(project);
    const slot = Number(element(`${project} [data-activity-cell]`).dataset.activityCell);
    await click(`${project} [data-activity-cell]`);
    await waitFor(conversation);
    const opened = Number(element('[data-day]').dataset.day);
    expect(opened).toBe(new Date(week).setDate(new Date(week).getDate() + Math.floor(slot / 8)));
    expect(element('[data-scale=day]').getAttribute('aria-pressed')).toBe('true');
    await click('[data-testid=activity-today]');
    expect(element('[data-day]').dataset.day).toBe(String(today));
  });

  it('月历里选一天，换长短时仍看包含它的那一段，以后的日子不能选', async () => {
    await open();
    await click(activityTab);
    await openScale('month');
    await click('.workbench-activity__date');
    await waitFor('[data-date="2026-12-21"]');
    expect(element('[data-date="2026-12-21"]').hasAttribute('disabled')).toBe(true);
    await click('.linnya-month-calendar__header button:not(.linnya-month-calendar__title)');
    await waitFor('[data-date="2026-11-12"]');
    await click('[data-date="2026-11-12"]');
    expect(shown()).toMatchObject({ from: day(11, 1), to: day(12, 1) });
    // 同一个月里改选另一天，看的还是这一段，不重读也不闪回骨架。
    await waitFor(project);
    const reads = source.totals.mock.calls.length;
    await click('.workbench-activity__date');
    await waitFor('[data-date="2026-11-11"]');
    await click('[data-date="2026-11-11"]');
    expect(document.querySelector(project)).not.toBeNull();
    expect(source.totals).toHaveBeenCalledTimes(reads);
    await click('.workbench-activity__date');
    await waitFor('[data-date="2026-11-12"]');
    await click('[data-date="2026-11-12"]');
    await click('[data-scale=week]');
    expect(shown()).toMatchObject({ from: day(11, 9), to: day(11, 16) });
    await click('[data-scale=day]');
    expect(element('[data-day]').dataset.day).toBe(String(day(11, 12)));
  });

  it('展开项目只多读这个项目的对话，进对话再返回仍是原来的一段和展开状态', async () => {
    await open();
    await click(activityTab);
    await openScale('month');
    await click(previous);
    await waitFor(project);
    await click(`${project} [aria-expanded]`);
    expect(shown()).toMatchObject({ from: day(11, 1), project_id: 'project-launch' });
    const row = '[data-range-conversation]';
    await waitFor(row);
    const listed = document.querySelectorAll(row).length;
    await click('[data-testid=activity-more-conversations]');
    const rows = document.querySelectorAll<HTMLElement>(row);
    expect(rows.length).toBeGreaterThan(listed);
    const last = rows[rows.length - 1];
    const id = last?.dataset.rangeConversation;
    const top = rows.length * 20;
    element('[data-testid=activity-scroll]').scrollTop = top;
    await click(`[data-range-conversation="${id}"] .workbench-range__name`);
    expect(source.conversation).toHaveBeenCalledWith(expect.objectContaining({ conversationId: id }));
    close();
    limitScroll(row);
    await open(true);
    await waitFor(`[data-range-conversation="${id}"]`);
    expect(source.totals.mock.calls.slice(-2).map(([query]) => query.from)).toEqual([day(11, 1), day(11, 1)]);
    await vi.waitFor(() => expect(element('[data-testid=activity-scroll]').scrollTop).toBe(top));
  });

  it('后台刷新时展开的对话一直留着，图和对话各重读一次，悬停的内容跟着更新', async () => {
    await open();
    await click(activityTab);
    await openScale('month');
    await click(`${project} [aria-expanded]`);
    const row = '[data-range-conversation]';
    await waitFor(row);
    const cell = element(`${project} [data-activity-cell]`);
    cell.focus();
    await waitFor('[data-testid=activity-detail] strong');
    const reads = source.totals.mock.calls.length;
    // 图先读完，对话还在路上。这一格的工作量变了。
    let work = 77 * 60_000;
    source.totals.mockImplementation(query => {
      if (query.project_id) return new Promise(() => undefined);
      const totals = workbenchActivityTotalsSample(busy, query, 'busy', now);
      return Promise.resolve({ ...totals, rows: totals.rows.map(item => ({ ...item, cells: item.cells.flatMap(value =>
        String(value.index) !== cell.dataset.activityCell ? [value] : work ? [{ ...value, work_ms: work }] : []) })) });
    });
    await refreshWorkbench();
    for (let turn = 0; turn < 5; turn++) await nextTick();
    expect(source.totals).toHaveBeenCalledTimes(reads + 2);
    expect(document.querySelector(row)).not.toBeNull();
    expect(element('[data-testid=activity-detail]').textContent).toContain('1 小时 17 分');
    work = 0;
    await refreshWorkbench();
    await vi.waitFor(() => expect(document.querySelector('[data-testid=activity-detail] strong')).toBeNull());
  });

  it('来源没读全时不报合计，读失败换一段不沿用上一段的图', async () => {
    source.totals.mockImplementation(async query => workbenchActivityTotalsSample(busy, query, 'partial', now));
    await open();
    await click(activityTab);
    await openScale('month');
    expect(document.querySelectorAll(problem)).toHaveLength(1);
    expect(document.querySelector('[data-testid=activity-totals]')).toBeNull();
    source.totals.mockRejectedValueOnce(new Error('读取中断'));
    await click(previous);
    await waitFor(problem);
    expect(document.querySelector('[data-testid=activity-range]')).toBeNull();
    await click(`${problem} button`);
    await waitFor(project);
  });
});

describe('已处理的列表', () => {
  const entry = '[data-testid=workbench-handled-open]';
  const page = '[data-testid=workbench-handled]';
  const handled = '[data-handled]';

  it('写明当时的选择，一页接一页读到最早一件，返回后回到入口', async () => {
    await open();
    await click(entry);
    await waitFor(handled);
    expect(element(page).textContent).toContain('先修超时');
    expect(element(page).textContent).toContain('第三位受访者的原话没有摘出来');
    while (tails.size) {
      const read = source.handled.mock.calls.length;
      await reachTail();
      await vi.waitFor(() => expect(source.handled.mock.calls.length).toBeGreaterThan(read));
      await nextTick();
      await nextTick();
    }
    const keys = [...document.querySelectorAll<HTMLElement>(handled)].map(row => row.dataset.handled);
    expect(new Set(keys).size).toBe(120);
    expect(keys).toHaveLength(120);
    await click('[data-testid=workbench-handled-back]');
    expect(document.querySelector(page)).toBeNull();
    await vi.waitFor(() => expect(document.activeElement).toBe(element(entry)));
  });

  it('读下一页失败时保留已有的，重试接着读；进对话再返回仍在原处', async () => {
    await open();
    await click(entry);
    await waitFor(handled);
    const first = document.querySelectorAll(handled).length;
    source.handled.mockRejectedValueOnce(new Error('读取中断'));
    await reachTail();
    await waitFor('[data-testid=workbench-handled-problem]');
    expect(document.querySelectorAll(handled)).toHaveLength(first);
    await click('[data-testid=workbench-handled-problem] button');
    await vi.waitFor(() => expect(document.querySelectorAll(handled).length).toBeGreaterThan(first));
    element(`${page} .workbench-activity__scroll`).scrollTop = 1200;
    await click('[data-handled="decision:0"]');
    expect(source.conversation).toHaveBeenCalledWith(expect.objectContaining({ conversationId: 'handled-0' }));
    close();
    limitScroll(handled);
    await open(true);
    await waitFor(handled);
    expect(element(`${page} .workbench-activity__scroll`).scrollTop).toBeLessThan(1200);
    await reachTail();
    await vi.waitFor(() => expect(element(`${page} .workbench-activity__scroll`).scrollTop).toBe(1200));
  });
});
