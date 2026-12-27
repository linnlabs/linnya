// @vitest-environment jsdom
import type { ProjectOverviewPageHost } from '@plugin/renderer/pluginContribution';
import { createApp, defineComponent, h, nextTick, ref } from 'vue';
import { describe, expect, it, vi } from 'vitest';
import type {
  ManagementFilter,
  ManagementPage,
  ManagementWindow,
} from '../../../shared/features/projectManagement/messages';
import { gridMessage } from '../localization/messages';
import {
  MANAGEMENT_TASK_ROW_HEIGHT,
  countsFromTables,
  decodeWindowRowToManagementTask,
  encodeManagementTaskToWindowRow,
  type ManagementTask,
} from './managementPresentation';
import ProjectManagementView from './ProjectManagementView.vue';
import {
  useProjectManagementState,
  type CreateProjectTableResult,
} from './useProjectManagementState';

interface RecordedRequest {
  readonly op: string;
  readonly filter?: string;
  readonly start?: number;
  readonly limit?: number;
}

function readMessageFallback(value: ReturnType<typeof gridMessage>): string {
  return typeof value === 'string' ? value : value.fallback;
}

async function flushUi(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await nextTick();
  await Promise.resolve();
  await nextTick();
}

function buildMockDataset(totalTasks: number): {
  readonly tasks: readonly ManagementTask[];
  readonly tables: ManagementPage['tables'];
  readonly byFilter: ReadonlyMap<ManagementFilter, readonly ManagementTask[]>;
} {
  const tasks: ManagementTask[] = [];
  let done = 0;
  let doing = 0;
  let waiting = 0;
  for (let i = 0; i < totalTasks; i += 1) {
    const mod = i % 10;
    const category =
      mod === 0
        ? 'review'
        : mod <= 2
          ? 'todo'
          : mod <= 4
            ? 'doing'
            : mod <= 8
              ? 'done'
              : 'canceled';
    const status =
      category === 'review'
        ? '待审核'
        : category === 'todo'
          ? '待办'
          : category === 'doing'
            ? '进行中'
            : category === 'done'
              ? '已完成'
              : '已取消';
    // 第 4 行是没有对话领取的进行中任务：后端把它标成“无人执行”，不列入待处理。
    const stranded = i === 3 ? ('unclaimed' as const) : null;
    const isWaiting = category === 'review' || (category === 'todo' && i % 20 === 1);
    if (category === 'done') done += 1;
    if (category === 'doing') doing += 1;
    if (isWaiting) waiting += 1;
    tasks.push({
      tableId: 'tbl_1',
      table: '研发冲刺.base',
      rowId: `row_${i + 1}`,
      title: `任务 #${i + 1}`,
      status,
      category,
      waiting: isWaiting,
      note: isWaiting ? `意见 #${i + 1}` : '',
      assignee: i % 3 === 0 ? { label: 'base.creator.user' } : i % 3 === 1 ? '林栖' : null,
      due: i % 2 === 0 ? '2026-12-15' : null,
      stranded,
    });
  }
  const tables: ManagementPage['tables'] = [
    {
      id: 'tbl_1',
      name: '研发冲刺.base',
      total: totalTasks,
      done,
      doing,
      waiting,
      updated: Date.now() - 60_000,
      creator: 'base.creator.user',
    },
    {
      id: 'tbl_2',
      name: '素材表.base',
      total: 42,
      done: null,
      doing: null,
      waiting: null,
      updated: Date.now() - 120_000,
      creator: 'base.creator.run',
    },
  ];
  const byFilter = new Map<ManagementFilter, readonly ManagementTask[]>([
    ['all', tasks],
    ['waiting', tasks.filter(t => t.waiting)],
    ['todo', tasks.filter(t => t.category === 'todo')],
    ['doing', tasks.filter(t => t.category === 'doing')],
    ['review', tasks.filter(t => t.category === 'review')],
    ['done', tasks.filter(t => t.category === 'done')],
    ['canceled', tasks.filter(t => t.category === 'canceled')],
    ['other', tasks.filter(t => t.category === '')],
  ]);
  return { tasks, tables, byFilter };
}

function createHarness(options: {
  readonly totalTasks: number;
  readonly deferWindow?: (req: RecordedRequest) => Promise<void> | null;
  readonly failNextWindow?: () => boolean;
  readonly createTable?: (name: string) => Promise<CreateProjectTableResult>;
}) {
  const dataset = buildMockDataset(options.totalTasks);
  const requests: RecordedRequest[] = [];
  const opened: Array<{ id: string; name: string; rowId?: string }> = [];
  let triggerObserve: (() => void) | null = null;

  const host: ProjectOverviewPageHost = {
    async invoke<T>(_channel: string, payload: unknown) {
      const msg = payload as Record<string, unknown>;
      const op = String(msg.op);
      const record: RecordedRequest = {
        op,
        filter: typeof msg.filter === 'string' ? msg.filter : undefined,
        start: typeof msg.start === 'number' ? msg.start : undefined,
        limit: typeof msg.limit === 'number' ? msg.limit : undefined,
      };
      requests.push(record);
      if (op === 'tables') {
        return { success: true, data: dataset.tables as unknown as T };
      }
      if (op === 'window') {
        const wait = options.deferWindow?.(record);
        if (wait) await wait;
        if (options.failNextWindow?.()) {
          return {
            success: false,
            error: 'window read failed',
            failureKind: 'application' as const,
          };
        }
        const filterKey = record.filter as ManagementFilter;
        const list = dataset.byFilter.get(filterKey) ?? [];
        const start = Math.min(record.start ?? 0, list.length);
        const limit = record.limit ?? 1;
        const reply: ManagementWindow = {
          start,
          total: list.length,
          rows: list.slice(start, start + limit),
        };
        return { success: true, data: reply as unknown as T };
      }
      throw new Error(`Unexpected op: ${op}`);
    },
  };

  const container = document.createElement('div');
  document.body.appendChild(container);

  const Wrapper = defineComponent({
    name: 'ProjectManagementTestHarness',
    setup() {
      const projectId = ref('proj_test');
      const hostRef = ref(host);
      const state = useProjectManagementState({
        projectId,
        host: hostRef,
        resolveText: text => text.fallback,
        formatScheduledDate: iso => iso.slice(0, 10),
        observeProject: (_id, refresh) => {
          triggerObserve = refresh;
          return () => {
            triggerObserve = null;
          };
        },
        openDocument: async (id, name, rowId) => {
          opened.push({ id, name, rowId });
        },
        createTable: options.createTable,
      });
      return () =>
        h(ProjectManagementView, {
          ready: state.ready.value,
          error: state.error.value,
          filter: state.filter.value,
          counts: state.counts.value,
          tables: state.tables.value,
          taskTotal: state.taskTotal.value,
          physicalBodyHeight: state.physicalBodyHeight.value,
          visibleSlots: state.visibleSlots.value,
          canCreateTable: state.canCreateTable.value,
          onCreateTable: state.createTable,
          label: (key: string) => readMessageFallback(gridMessage(`base.management.${key}`)),
          creatorText: (key: string) => readMessageFallback(gridMessage(key)),
          historyTime: () => '刚刚',
          historyDateTime: () => '2026年12月1日 12:00',
          'onUpdate:filter': state.setFilter,
          onOpen: (id: string, name: string, rowId?: string) => {
            void state.open(id, name, rowId);
          },
          onViewportElement: state.setViewportElement,
          onViewportScroll: state.onViewportScroll,
          onViewportWheel: state.onViewportWheel,
        });
    },
  });

  const app = createApp(Wrapper);
  app.mount(container);

  return {
    container,
    dataset,
    requests,
    opened,
    triggerObserve: () => triggerObserve?.(),
    unmount: () => {
      app.unmount();
      container.remove();
    },
  };
}

describe('ProjectManagement windowed rendering', () => {
  it('encodes and decodes ManagementTask rows cleanly through BaseWindowRow', () => {
    const taskA: ManagementTask = {
      tableId: 'tbl_1',
      table: '冲刺.base',
      rowId: 'r_1',
      title: '核对窗口',
      status: '待审核',
      category: 'review',
      waiting: true,
      note: '已完成',
      assignee: { label: 'base.creator.user' },
      due: '2026-12-20',
      stranded: 'undelivered',
    };
    const taskB: ManagementTask = {
      ...taskA,
      rowId: 'r_2',
      assignee: '林栖',
      due: null,
      waiting: false,
    };
    const taskC: ManagementTask = {
      ...taskA,
      rowId: 'r_3',
      assignee: null,
    };
    expect(decodeWindowRowToManagementTask(encodeManagementTaskToWindowRow(taskA))).toEqual(taskA);
    expect(decodeWindowRowToManagementTask(encodeManagementTaskToWindowRow(taskB))).toEqual(taskB);
    expect(decodeWindowRowToManagementTask(encodeManagementTaskToWindowRow(taskC))).toEqual(taskC);
    expect(
      countsFromTables([
        {
          id: 't1',
          name: 'a.base',
          total: 100,
          done: 40,
          doing: 20,
          waiting: 15,
          updated: null,
          creator: null,
        },
        {
          id: 't2',
          name: 'notes.base',
          total: 500,
          done: null,
          doing: null,
          waiting: null,
          updated: null,
          creator: null,
        },
      ])
    ).toEqual({ all: 100, done: 40, doing: 20, waiting: 15 });
  });

  it('mounts only visible + overscan rows for 10,000 tasks and never calls legacy op=read', async () => {
    const { container, requests, opened, unmount } = createHarness({ totalTasks: 10_000 });
    await flushUi();

    // 绝不调用全量 read，所有窗口请求的 limit 均不超过后端上限 500。
    expect(requests.some(r => r.op === 'read')).toBe(false);
    expect(requests.some(r => r.op === 'tables')).toBe(true);
    for (const req of requests.filter(r => r.op === 'window')) {
      expect(req.limit).toBeGreaterThanOrEqual(1);
      expect(req.limit).toBeLessThanOrEqual(500);
    }

    // 切到“全部”（10,000 行）
    const tabs = Array.from(container.querySelectorAll<HTMLElement>('[role="tab"]'));
    const allTab = tabs.find(tab => (tab.textContent ?? '').includes('全部'));
    expect(allTab).toBeDefined();
    expect(allTab!.textContent).toContain('10000');

    allTab!.click();
    await flushUi();

    const taskRows = Array.from(
      container.querySelectorAll<HTMLElement>('.base-management__table--tasks .base-management__row')
    );
    expect(taskRows.length).toBeGreaterThan(0);
    expect(taskRows.length).toBeLessThan(40);
    expect(taskRows[0]!.textContent).toContain('任务 #1');

    const canvas = container.querySelector<HTMLElement>('.base-management__task-canvas');
    expect(canvas?.style.height).toBe(`${10_000 * MANAGEMENT_TASK_ROW_HEIGHT}px`);

    // 点击首行任务仍正常打开对应表与行
    taskRows[0]!.click();
    await flushUi();
    expect(opened).toEqual([{ id: 'tbl_1', name: '研发冲刺.base', rowId: 'row_1' }]);

    // 点击表列表仍正常打开对应表
    const tableRows = Array.from(
      container.querySelectorAll<HTMLElement>('.base-management__table--tables .base-management__row')
    );
    expect(tableRows.length).toBe(2);
    tableRows[0]!.click();
    await flushUi();
    expect(opened[1]).toEqual({ id: 'tbl_1', name: '研发冲刺.base', rowId: undefined });

    unmount();
  });

  it('loads target window on scroll, shows pending slots while in flight, and resets scroll to top on filter switch', async () => {
    const pendingResolvers: Array<() => void> = [];
    const { container, requests, unmount } = createHarness({
      totalTasks: 10_000,
      deferWindow: req => {
        if (req.filter === 'all' && (req.start ?? 0) >= 4800) {
          return new Promise<void>(resolve => {
            pendingResolvers.push(resolve);
          });
        }
        return null;
      },
    });
    await flushUi();

    const tabs = Array.from(container.querySelectorAll<HTMLElement>('[role="tab"]'));
    const allTab = tabs.find(tab => (tab.textContent ?? '').includes('全部'))!;
    allTab.click();
    await flushUi();

    const viewport = container.querySelector<HTMLDivElement>('[data-management-task-viewport="true"]')!;
    // 滚到第 5000 行附近（5000 * 36 = 180,000px）
    viewport.scrollTop = 5000 * MANAGEMENT_TASK_ROW_HEIGHT;
    viewport.dispatchEvent(new Event('scroll'));
    await nextTick();

    // 在途请求尚未返回时，用等高占位行兜底，不出现完全空白
    const pendingRows = container.querySelectorAll('[data-management-row-pending="true"]');
    expect(pendingRows.length).toBeGreaterThan(0);

    // 放行全部在途视口与预取窗口后，第 5001 行正确渲染
    expect(pendingResolvers.length).toBeGreaterThan(0);
    while (pendingResolvers.length > 0) {
      pendingResolvers.shift()!();
    }
    await flushUi();

    expect(container.querySelectorAll('[data-management-row-pending="true"]').length).toBe(0);
    const loadedRows = Array.from(
      container.querySelectorAll<HTMLElement>('.base-management__table--tasks .base-management__row')
    );
    expect(loadedRows.length).toBeLessThan(40);
    expect(loadedRows.some(row => (row.textContent ?? '').includes('任务 #5001'))).toBe(true);

    // 切换筛选条件（全部 -> 待办）：滚动位置必须立刻回到顶部
    const todoTab = tabs.find(tab => (tab.textContent ?? '').includes('待办'))!;
    todoTab.click();
    await flushUi();

    expect(viewport.scrollTop).toBe(0);
    const todoRows = Array.from(
      container.querySelectorAll<HTMLElement>('.base-management__table--tasks .base-management__row')
    );
    expect(todoRows.length).toBeGreaterThan(0);
    expect(todoRows[0]!.textContent).toContain('待办');
    expect(requests.some(r => r.op === 'window' && r.filter === 'todo' && r.start === 0)).toBe(true);

    unmount();
  });

  it('renders empty state when project has zero tasks and preserves scroll position on project change refresh', async () => {
    const emptyHarness = createHarness({ totalTasks: 0 });
    await flushUi();
    expect(emptyHarness.container.querySelector('.base-management__empty')?.textContent).toContain(
      '待处理的任务'
    );
    emptyHarness.unmount();

    const liveHarness = createHarness({ totalTasks: 500 });
    await flushUi();
    const allTab = Array.from(
      liveHarness.container.querySelectorAll<HTMLElement>('[role="tab"]')
    ).find(tab => (tab.textContent ?? '').includes('全部'))!;
    allTab.click();
    await flushUi();

    const viewport = liveHarness.container.querySelector<HTMLDivElement>(
      '[data-management-task-viewport="true"]'
    )!;
    viewport.scrollTop = 250 * MANAGEMENT_TASK_ROW_HEIGHT;
    viewport.dispatchEvent(new Event('scroll'));
    await flushUi();

    liveHarness.triggerObserve();
    await flushUi();

    expect(viewport.scrollTop).toBe(250 * MANAGEMENT_TASK_ROW_HEIGHT);
    const rowsAfterRefresh = Array.from(
      liveHarness.container.querySelectorAll<HTMLElement>(
        '.base-management__table--tasks .base-management__row'
      )
    );
    expect(rowsAfterRefresh.some(r => (r.textContent ?? '').includes('任务 #251'))).toBe(true);
    liveHarness.unmount();
  });

  it('marks in-progress tasks nobody is working on next to the title, outside the waiting list', async () => {
    const harness = createHarness({ totalTasks: 30 });
    await flushUi();
    expect(harness.container.querySelector('[data-management-stranded]')).toBeNull();
    const doingTab = Array.from(harness.container.querySelectorAll<HTMLElement>('[role="tab"]'))
      .find(tab => (tab.textContent ?? '').includes('进行中'));
    doingTab?.click();
    await flushUi();
    const rows = Array.from(
      harness.container.querySelectorAll<HTMLElement>(
        '.base-management__table--tasks .base-management__row'
      )
    );
    const marked = rows.filter(r => r.querySelector('[data-management-stranded]'));
    expect(marked).toHaveLength(1);
    expect(marked[0].textContent).toContain('任务 #4');
    const badge = marked[0].querySelector<HTMLElement>('[data-management-stranded="unclaimed"]');
    expect(badge?.textContent?.trim()).toBe('无人执行');
    // 标记与任务名同在一格，状态格保持纯文字，窄宽时由任务名截断让位。
    expect(badge?.closest('.base-management__cell--name')).not.toBeNull();
    harness.unmount();
  });

  it('surfaces IPC failure into the error alert banner', async () => {
    let shouldFail = true;
    const spy = vi.fn(() => {
      if (!shouldFail) return false;
      shouldFail = false;
      return true;
    });
    const { container, unmount } = createHarness({ totalTasks: 20, failNextWindow: spy });
    await flushUi();
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('window read failed');
    unmount();
  });

  it('creates a new table from the tables section header and opens data.documentId on success', async () => {
    const createCalls: string[] = [];
    const { container, opened, unmount } = createHarness({
      totalTasks: 5,
      createTable: async name => {
        createCalls.push(name);
        if (name === '重名表') {
          return {
            success: false,
            error: 'duplicate',
            userMessage: { key: 'workspace.duplicate', fallback: '已存在同名文件：重名表.base' },
          };
        }
        return { success: true, data: { documentId: 'doc_created_99' } };
      },
    });
    await flushUi();

    const trigger = container.querySelector<HTMLButtonElement>('[data-management-create-table="true"]');
    expect(trigger).not.toBeNull();
    expect(trigger!.textContent).toContain('新建表');

    trigger!.click();
    await flushUi();

    const input = document.body.querySelector<HTMLInputElement>(
      '[data-management-create-name-input="true"] input, input[data-management-create-name-input="true"]'
    );
    const submitBtn = document.body.querySelector<HTMLButtonElement>(
      '[data-management-create-submit="true"]'
    );
    expect(input).not.toBeNull();
    expect(submitBtn).not.toBeNull();

    // 空名校验不调用后端创建。
    submitBtn!.click();
    await flushUi();
    expect(createCalls).toHaveLength(0);
    expect(document.body.querySelector('[data-management-create-error="true"]')?.textContent).toContain(
      '请输入表名'
    );

    // 重名失败保留弹窗与输入并展示可读错误。
    input!.value = '重名表';
    input!.dispatchEvent(new Event('input', { bubbles: true }));
    await flushUi();
    submitBtn!.click();
    await flushUi();
    expect(createCalls).toEqual(['重名表']);
    expect(document.body.querySelector('[data-management-create-dialog="true"]')).not.toBeNull();
    expect(document.body.querySelector('[data-management-create-error="true"]')?.textContent).toContain(
      '已存在同名文件'
    );

    // 合法表名创建成功后用 data.documentId 打开并关闭弹窗。
    input!.value = '项目跟踪';
    input!.dispatchEvent(new Event('input', { bubbles: true }));
    await flushUi();
    submitBtn!.click();
    await flushUi();
    await new Promise(resolve => setTimeout(resolve, 260));
    await nextTick();

    expect(createCalls).toEqual(['重名表', '项目跟踪']);
    expect(opened).toEqual([{ id: 'doc_created_99', name: '项目跟踪.base', rowId: undefined }]);
    expect(document.body.querySelector('[data-management-create-dialog="true"]')).toBeNull();
    unmount();
  });
});
