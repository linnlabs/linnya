// @vitest-environment jsdom
import { createApp, nextTick } from 'vue';
import { createPinia, setActivePinia, type Pinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WorkbenchSummary } from '@app/schemas/workbench';

const source = vi.hoisted(() => ({
  summary: null as unknown,
  reads: 0,
  publish: null as ((stepOnly: boolean) => void) | null,
}));
const navigation = vi.hoisted(() => ({
  openConversation: vi.fn(async (_request: unknown) => undefined),
  openProjectOverview: vi.fn(async (_projectId: string) => undefined),
  openScheduledTasks: vi.fn(async (_target: unknown) => undefined),
}));
vi.mock('@/domains/workbench/adapters/workbenchClient', () => ({
  readWorkbenchSummary: async () => { source.reads += 1; return source.summary; },
  subscribeWorkbenchChanged: (listener: (stepOnly: boolean) => void) => { source.publish = listener; return () => undefined; },
  setProgressDocument: async () => undefined,
  clearProgressDocument: async () => undefined,
}));
vi.mock('@/shared/ports/workspaceNavigationPort', () => ({ getWorkspaceNavigationPort: () => navigation }));
vi.mock('@/domains/conversation/ui/MarkstreamRenderer.vue', () => ({ default: { props: ['content'], template: '<p />' } }));

import { useConversationActivitySeenStore } from '@/domains/conversation/features/conversation-activity/store/conversationActivitySeenStore';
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

  it('看过的失败不再提示，项目随之归入没有动静；待办和没看过的提示不受影响', async () => {
    const busy = workbenchScenarios.busy(NOW);
    const [launch, research] = busy.projects;
    if (!launch || !research) throw new Error('场景缺少项目');
    const failure = research.notices.filter(notice => notice.kind === 'run_failed');
    const root = await open({ ...busy, projects: [launch, { ...research, running: [], notices: failure }] });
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
