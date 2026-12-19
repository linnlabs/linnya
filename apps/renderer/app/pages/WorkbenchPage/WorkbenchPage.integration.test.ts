// @vitest-environment jsdom
import { createApp, nextTick } from 'vue';
import { createPinia, setActivePinia, type Pinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DecisionAnswerResponse } from '@app/schemas/conversation-decisions';
import type { WorkbenchSummary } from '@app/schemas/workbench';

const source = vi.hoisted(() => ({
  summary: null as unknown,
  reads: 0,
  /** 给出时由用例决定这一次读取何时结束、成功还是失败。 */
  pending: null as Promise<unknown> | null,
  publish: null as ((stepOnly: boolean) => void) | null,
}));
const navigation = vi.hoisted(() => ({
  openConversation: vi.fn(async (_request: unknown) => undefined),
  openProjectOverview: vi.fn(async (_projectId: string) => undefined),
  openScheduledTasks: vi.fn(async (_target: unknown) => undefined),
}));
vi.mock('@/domains/workbench/adapters/workbenchClient', () => ({
  readWorkbenchSummary: () => { source.reads += 1; return source.pending ?? Promise.resolve(source.summary); },
  subscribeWorkbenchChanged: (listener: (stepOnly: boolean) => void) => { source.publish = listener; return () => undefined; },
  setProgressDocument: async () => undefined,
  clearProgressDocument: async () => undefined,
}));
vi.mock('@/shared/ports/workspaceNavigationPort', () => ({ getWorkspaceNavigationPort: () => navigation }));
vi.mock('@/domains/conversation/ui/message/components/MarkstreamRenderer.vue', () => ({ __esModule: true, default: { props: ['content'], render: () => null } }));

import { useConversationActivitySeenStore } from '@/domains/conversation/features/conversation-activity/store/conversationActivitySeenStore';
import { registerDecisionCardPort } from '@/domains/conversation/features/decision-cards';
import { startWorkbenchLifecycle, useWorkbenchStore } from '@/domains/workbench';
import { workbenchScenarios } from '@/domains/workbench/testing/workbenchScenarios';
import WorkbenchPage from './WorkbenchPage.vue';

const NOW = Date.UTC(2026, 5, 1, 8);
let pinia: Pinia;
let unmount: (() => void) | null = null;

beforeEach(() => {
  pinia = createPinia();
  setActivePinia(pinia);
  source.reads = 0;
  source.pending = null;
  vi.clearAllMocks();
});
afterEach(() => {
  unmount?.();
  unmount = null;
  document.body.innerHTML = '';
});

async function open(summary: WorkbenchSummary): Promise<HTMLElement> {
  source.summary = summary;
  const root = document.createElement('div');
  document.body.append(root);
  const app = createApp(WorkbenchPage, { scene: { returning: false } });
  app.use(pinia);
  app.mount(root);
  unmount = () => app.unmount();
  await vi.waitFor(() => expect(root.querySelector('[data-testid="workbench-view"] [data-project-id]')).not.toBeNull(), { timeout: 10_000 });
  return root;
}

const projectIds = (root: HTMLElement, testId: string): (string | undefined)[] =>
  [...root.querySelectorAll<HTMLElement>(`[data-testid="${testId}"]`)].map(element => element.dataset.projectId);

function click(root: HTMLElement, testId: string, text: string): void {
  const row = [...root.querySelectorAll<HTMLElement>(`[data-testid="${testId}"]`)].find(element => element.textContent?.includes(text));
  if (!row) throw new Error(`没有找到 ${text}`);
  row.click();
}

describe('工作台页面', () => {
  it('提问、审批和运行点开回到各自的对话，暂停的定时任务打开那条任务', async () => {
    const root = await open(workbenchScenarios.busy(NOW));
    click(root, 'workbench-need', '安装表格处理需要的 Python 包');
    click(root, 'workbench-run', '准备第二轮用户访谈');
    expect(navigation.openConversation.mock.calls.map(([request]) => request)).toEqual([
      { conversationId: 'conversation-data', scope: { kind: 'project', projectId: 'project-launch' } },
      { conversationId: 'conversation-interview', scope: { kind: 'project', projectId: 'project-launch' } },
    ]);
    click(root, 'workbench-notice', '每日电价监测');
    expect(navigation.openScheduledTasks).toHaveBeenCalledWith({ projectId: 'project-research', scheduledTaskId: 'schedule-1' });
  });

  it('决策卡点开就地选定，数字随之减少；也能打开提出它的对话并定位到那张卡', async () => {
    const busy = workbenchScenarios.busy(NOW);
    const detail = workbenchScenarios.decisionCard(NOW, 'project-launch');
    detail.proposal.materials.push({ kind: 'document', title: '方案', node_id: 'doc', path: 'workspace:/方案', version: 'v1' });
    detail.material_states.push('current');
    const read = vi.fn(async (_id: string, _signal: AbortSignal) => detail).mockRejectedValueOnce(new Error('offline'));
    const answer = vi.fn(async (_id: string, _request: unknown): Promise<DecisionAnswerResponse> => {
      const [need] = busy.projects.flatMap(project => project.needs.flatMap(item => (item.kind === 'decision' ? [item] : [])));
      if (!need) throw new Error('场景缺少决策卡');
      source.summary = { ...busy, projects: busy.projects.map(project => ({ ...project, needs: project.needs.filter(item => item !== need) })) };
      return { outcome: 'accepted', card: { ...detail, status: 'answered' } };
    }).mockResolvedValueOnce({
      outcome: 'materials_changed', card: { ...detail, material_states: ['changed'], materials_revision: 'reviewed' },
    });
    registerDecisionCardPort({
      read, answer, list: async () => [], loadImage: async () => null, watch: () => () => undefined,
      canPreviewDocument: () => false, documentPreview: {}, openDocument: async () => undefined,
    });
    const root = await open(busy);
    expect(read).not.toHaveBeenCalled();
    click(root, 'workbench-need', '定价页先上两档还是三档');
    const card = await vi.waitFor(() => {
      const found = root.querySelector<HTMLElement>('[data-testid="workbench-decision"]');
      if (!found) throw new Error('卡片没有展开');
      return found;
    });
    await vi.waitFor(() => expect(card.querySelector('[role=alert] button')).not.toBeNull());
    expect(read).toHaveBeenCalledTimes(1);
    card.querySelector<HTMLButtonElement>('[role=alert] button')?.click();
    await vi.waitFor(() => expect(card.querySelector('form')).not.toBeNull());
    expect(read.mock.calls.map(([id]) => id)).toEqual([detail.id, detail.id]);
    expect(navigation.openConversation).not.toHaveBeenCalled();
    [...card.querySelectorAll('button')].find(button => button.textContent?.trim() === '打开对话')?.click();
    expect(navigation.openConversation).toHaveBeenCalledWith({
      conversationId: 'conversation-pricing', decisionCardId: 'decision-pricing',
      scope: { kind: 'project', projectId: 'project-launch' },
    });

    card.querySelector<HTMLInputElement>('input[type="radio"]')?.click();
    await nextTick();
    card.querySelector('form')?.requestSubmit();
    await vi.waitFor(() => expect(answer).toHaveBeenCalledWith('decision-pricing', { option_id: 'two', note: null, materials_revision: null }));
    await nextTick();
    // 键盘用户在提交按钮上回车：提交成了，焦点接到剩下的第一件事上，不掉回页面开头。
    const submit = card.querySelector<HTMLButtonElement>('form [type="submit"]');
    submit?.focus();
    card.querySelector('form')?.requestSubmit();
    await vi.waitFor(() => expect(answer).toHaveBeenLastCalledWith(detail.id, { option_id: 'two', note: null, materials_revision: 'reviewed' }));
    await vi.waitFor(() => expect(root.querySelector('[data-testid="workbench-decision"]')).toBeNull());
    expect(root.textContent).not.toContain('定价页先上两档还是三档');
    await vi.waitFor(() => expect(document.activeElement).toBe(root.querySelector('[data-testid="workbench-need"]')));
  });

  it('活刚做完的项目照常展开，一天没有更新或没有内容可看才收成一行', async () => {
    const busy = workbenchScenarios.busy(NOW);
    const [launch] = busy.projects;
    if (!launch) throw new Error('场景缺少项目');
    const finished = { ...launch, running: [], needs: [], notices: [] };
    const created = { ...finished, project_id: 'project-new', name: '刚新建的项目', progress: null, outputs: [] };
    const root = await open({ ...busy, projects: [finished, created], needs_user_count: 0 });
    expect(projectIds(root, 'workbench-project')).toEqual(['project-launch']);
    expect(projectIds(root, 'workbench-quiet-project')).toEqual(['project-new']);
    expect(root.querySelector('[data-testid="workbench-empty"]')).toBeNull();

    useWorkbenchStore().applySummary({ ...busy, projects: [{ ...finished, last_active_at: NOW - 25 * 60 * 60_000 }], needs_user_count: 0 });
    await nextTick();
    expect(projectIds(root, 'workbench-quiet-project')).toEqual(['project-launch']);
    expect(root.querySelector('[data-testid="workbench-empty"]')).not.toBeNull();
  });

  it('看过的失败不再提示，项目随之归入没有动静；待办和没看过的提示不受影响', async () => {
    const busy = workbenchScenarios.busy(NOW);
    const [launch, research] = busy.projects;
    if (!launch || !research) throw new Error('场景缺少项目');
    const failure = research.notices.filter(notice => notice.kind === 'run_failed');
    const root = await open({ ...busy, projects: [launch, { ...research, running: [], notices: failure, last_active_at: NOW - 2 * 24 * 60 * 60_000 }] });
    expect(projectIds(root, 'workbench-project')).toEqual(['project-launch', 'project-research']);

    useConversationActivitySeenStore().markSeen('conversation-report', 'notice-1');
    await nextTick();
    expect(projectIds(root, 'workbench-project')).toEqual(['project-launch']);
    expect(projectIds(root, 'workbench-quiet-project')).toEqual(['project-research']);
    expect(root.querySelectorAll('[data-testid="workbench-need"]')).toHaveLength(launch.needs.length);
  });

  it('任务没读到和任务插件没启用说得不一样，都不显示成 0', async () => {
    const partial = workbenchScenarios.partial(NOW);
    const root = await open(partial);
    const state = () => root.querySelector('[data-testid="workbench-task-state"]')?.textContent?.trim();
    expect(state()).toBe('任务数据未读取');
    expect(root.querySelector('[data-testid="workbench-partial"]')).not.toBeNull();

    useWorkbenchStore().applySummary({ ...partial, unavailable: [] });
    await nextTick();
    expect(state()).toBe('任务插件未启用');
    expect(root.querySelector('[data-testid="workbench-partial"]')).toBeNull();
  });

  it('待办来源没读到时，不把空列表说成没有事，也不把项目归为没有动静', async () => {
    const [launch, ...rest] = workbenchScenarios.busy(NOW).projects;
    if (!launch) throw new Error('场景缺少项目');
    const known = { ...workbenchScenarios.busy(NOW), projects: [{ ...launch, needs: [] }, ...rest], needs_user_count: 0 };
    const root = await open(known);
    const text = (selector: string) => root.querySelector(selector)?.textContent?.trim();
    const none = text('.workbench-block--needs .workbench-block__none');
    const quiet = text('.workbench-view__quiet .workbench-block__title');
    expect(useWorkbenchStore().isNeedsCountPartial).toBe(false);

    useWorkbenchStore().applySummary({ ...known, unavailable: ['approvals'] });
    await nextTick();
    expect(text('.workbench-block--needs .workbench-block__none')).not.toBe(none);
    expect(text('.workbench-view__quiet .workbench-block__title')).not.toBe(quiet);
    expect(useWorkbenchStore().isNeedsCountPartial).toBe(true);
  });

  it('重读失败时留着上次的内容并说明不是最新；期间的变化仍会补读，读到后说明消失', async () => {
    const stop = startWorkbenchLifecycle();
    const root = await open(workbenchScenarios.busy(NOW));
    await vi.waitFor(() => expect(useWorkbenchStore().loadState).toBe('ready'));
    const needs = root.querySelectorAll('[data-testid="workbench-need"]').length;

    source.pending = Promise.reject(new Error('读取中断'));
    source.publish?.(false);
    await vi.waitFor(() => expect(root.querySelector('[data-testid="workbench-partial"]')).not.toBeNull());
    expect(root.querySelectorAll('[data-testid="workbench-need"]')).toHaveLength(needs);
    expect(useWorkbenchStore().isNeedsCountPartial).toBe(true);

    let fail: (reason: Error) => void = () => undefined;
    source.pending = new Promise((_resolve, reject) => { fail = reject; });
    source.publish?.(false);
    source.publish?.(false);
    source.pending = null;
    fail(new Error('读取中断'));
    await vi.waitFor(() => expect(root.querySelector('[data-testid="workbench-partial"]')).toBeNull());
    expect(useWorkbenchStore().isNeedsCountPartial).toBe(false);
    stop();
  });

  it('整次重读失败时待办与运行的空栏都说未读取，恢复后回到确定空态；只有进展失败不影响待办空态', async () => {
    const busy = workbenchScenarios.busy(NOW);
    const [launch] = busy.projects;
    if (!launch) throw new Error('场景缺少项目');
    const needsEmpty = { ...launch, project_id: 'project-needs-empty', name: '待办为空', needs: [] };
    const runsEmpty = {
      ...launch,
      project_id: 'project-runs-empty',
      name: '运行为空',
      running: [],
      needs: launch.needs.slice(0, 1),
    };
    const summary = { ...busy, projects: [needsEmpty, runsEmpty], needs_user_count: 1 };
    const stop = startWorkbenchLifecycle();
    const root = await open(summary);
    await vi.waitFor(() => expect(useWorkbenchStore().loadState).toBe('ready'));
    const emptyText = (projectId: string, block: 'needs' | 'running') => root
      .querySelector(`[data-project-id="${projectId}"] .workbench-block--${block} .workbench-block__none`)
      ?.textContent?.trim();

    expect(emptyText('project-needs-empty', 'needs')).toBe('没有需要你处理的事。');
    expect(emptyText('project-runs-empty', 'running')).toBe('目前没有 Agent 在工作。');

    source.pending = Promise.reject(new Error('读取中断'));
    source.publish?.(false);
    await vi.waitFor(() => expect(useWorkbenchStore().loadState).toBe('stale'));
    expect(emptyText('project-needs-empty', 'needs'))
      .toBe('待办未读取完整，暂时无法确定是否有需要你处理的事。');
    expect(emptyText('project-runs-empty', 'running')).toBe('运行状态未读取。');

    source.pending = null;
    source.publish?.(false);
    await vi.waitFor(() => expect(useWorkbenchStore().loadState).toBe('ready'));
    expect(emptyText('project-needs-empty', 'needs')).toBe('没有需要你处理的事。');
    expect(emptyText('project-runs-empty', 'running')).toBe('目前没有 Agent 在工作。');

    source.summary = { ...summary, unavailable: ['progress'] };
    source.publish?.(false);
    await vi.waitFor(() => expect(useWorkbenchStore().summary?.unavailable).toEqual(['progress']));
    expect(useWorkbenchStore().loadState).toBe('ready');
    expect(emptyText('project-needs-empty', 'needs')).toBe('没有需要你处理的事。');
    stop();
  });

  it('页面打开时工具换步会重读，离开后只跟“需要你”的变化', async () => {
    const stop = startWorkbenchLifecycle();
    await open(workbenchScenarios.noTable(NOW));
    const settle = () => new Promise(resolve => setTimeout(resolve, 0));
    const readsAfter = async (stepOnly: boolean): Promise<number> => {
      const before = source.reads;
      source.publish?.(stepOnly);
      await settle();
      return source.reads - before;
    };
    await settle();
    expect(await readsAfter(true)).toBe(1);
    unmount?.();
    unmount = null;
    expect(await readsAfter(true)).toBe(0);
    expect(await readsAfter(false)).toBe(1);
    stop();
  });
});
