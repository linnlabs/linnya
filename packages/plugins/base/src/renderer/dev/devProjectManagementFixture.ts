import { formatHistoryDateTime, formatHistoryTime } from '@app/schemas';
import { sleep } from '@linnya/foundation';
import type { ProjectOverviewPageHost } from '@plugin/renderer/pluginContribution';
import { defineComponent, h, ref } from 'vue';
import type {
  ManagementFilter,
  ManagementPage,
  ManagementWindow,
} from '../../shared/features/projectManagement/messages';
import { gridMessage } from '../features/localization/messages';
import ProjectManagementView from '../features/projectManagement/ProjectManagementView.vue';
import { useProjectManagementState } from '../features/projectManagement/useProjectManagementState';
import type { ManagementTask } from '../features/projectManagement/managementPresentation';
import '../features/projectManagement/management.css';

interface DevManagementTableSpec {
  readonly id: string;
  readonly name: string;
  readonly creator: string;
}

const TABLE_SPECS: readonly DevManagementTableSpec[] = [
  { id: 'tbl_sprint', name: '研发冲刺.base', creator: 'base.creator.user' },
  { id: 'tbl_content', name: '内容发布.base', creator: 'base.creator.run' },
  { id: 'tbl_delivery', name: '客户交付.base', creator: 'base.creator.user' },
];

function readFallback(value: ReturnType<typeof gridMessage>): string {
  return typeof value === 'string' ? value : value.fallback;
}

export function createDevProjectManagementHost(options: {
  readonly rows: number;
  readonly delayMs: number;
}) {
  const totalTasks = Math.max(0, Math.floor(options.rows));
  const delayMs = Math.max(0, Math.floor(options.delayMs));
  const now = Date.now();
  const tasks: ManagementTask[] = [];
  const tableStats = new Map<
    string,
    { total: number; done: number; doing: number; waiting: number }
  >();
  for (const spec of TABLE_SPECS) {
    tableStats.set(spec.id, { total: 0, done: 0, doing: 0, waiting: 0 });
  }

  const names = ['林栖', '周越', '研究助手', '质检助手'] as const;
  for (let i = 0; i < totalTasks; i += 1) {
    const spec = i < totalTasks * 0.5 ? TABLE_SPECS[0] : i < totalTasks * 0.8 ? TABLE_SPECS[1] : TABLE_SPECS[2];
    const mod = i % 100;
    let category: string;
    let status: string;
    let waiting = false;
    let note = '';
    if (mod < 4) {
      category = 'review';
      status = '待审核';
      waiting = true;
      note = `已完成第 ${i + 1} 项核验，请确认输出`;
    } else if (mod < 30) {
      category = 'todo';
      status = '待办';
      waiting = mod < 6;
      note = waiting ? '请补充边界样本后重试' : '';
    } else if (mod < 54) {
      category = 'doing';
      status = '进行中';
    } else if (mod < 94) {
      category = 'done';
      status = '已完成';
    } else if (mod < 96) {
      // 没有类别的状态选项，进“其他”页签。
      category = '';
      status = '暂停';
    } else {
      category = 'canceled';
      status = '已取消';
    }
    const assignee =
      i % 7 === 0
        ? ({ label: 'base.creator.user' } as const)
        : i % 5 === 0
          ? null
          : names[i % names.length];
    const day = String((i % 28) + 1).padStart(2, '0');
    const month = String(((i >> 5) % 12) + 1).padStart(2, '0');
    tasks.push({
      tableId: spec.id,
      table: spec.name,
      rowId: `row_${String(i + 1).padStart(5, '0')}`,
      title: `任务 #${i + 1} · 多维表批量验收条目`,
      status,
      category,
      waiting,
      note,
      assignee,
      due: i % 3 === 0 ? null : `2026-${month}-${day}`,
      stranded: null,
    });
    const st = tableStats.get(spec.id)!;
    st.total += 1;
    if (category === 'done') st.done += 1;
    if (category === 'doing') st.doing += 1;
    if (waiting) st.waiting += 1;
  }

  const tables: ManagementPage['tables'][number][] = [
    ...TABLE_SPECS.map((spec, idx) => {
      const st = tableStats.get(spec.id)!;
      return {
        id: spec.id,
        name: spec.name,
        total: st.total,
        done: st.done,
        doing: st.doing,
        waiting: st.waiting,
        updated: now - (idx + 1) * 3_600_000,
        creator: spec.creator,
      };
    }),
    {
      id: 'tbl_assets',
      name: '参考素材.base',
      total: 320,
      done: null,
      doing: null,
      waiting: null,
      updated: now - 86_400_000,
      creator: 'base.creator.user',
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

  const ipcCalls: Array<{ op: string; filter?: string; start?: number; limit?: number }> = [];

  const host: ProjectOverviewPageHost = {
    async invoke<T>(_channel: string, payload: unknown) {
      if (delayMs > 0) await sleep(delayMs);
      const msg = payload as Record<string, unknown>;
      const op = String(msg.op);
      ipcCalls.push({
        op,
        filter: typeof msg.filter === 'string' ? msg.filter : undefined,
        start: typeof msg.start === 'number' ? msg.start : undefined,
        limit: typeof msg.limit === 'number' ? msg.limit : undefined,
      });
      if (op === 'tables') {
        return { success: true, data: tables as unknown as T };
      }
      if (op === 'count') {
        return { success: true, data: (byFilter.get('waiting')?.length ?? 0) as unknown as T };
      }
      if (op === 'window') {
        const filterKey = msg.filter as ManagementFilter;
        const list = byFilter.get(filterKey) ?? [];
        const start = Math.min(Number(msg.start ?? 0), list.length);
        const limit = Math.max(1, Math.min(500, Number(msg.limit ?? 1)));
        const reply: ManagementWindow = {
          start,
          total: list.length,
          rows: list.slice(start, start + limit),
        };
        return { success: true, data: reply as unknown as T };
      }
      return { success: true, data: null as unknown as T };
    },
  };

  return { host, ipcCalls, tables };
}

export function createDevProjectManagementApp(options: {
  readonly rows: number;
  readonly delayMs: number;
}) {
  const { host, tables } = createDevProjectManagementHost(options);
  let createdSeq = 0;
  return defineComponent({
    name: 'DevProjectManagementApp',
    setup() {
      const projectId = ref('proj_dev');
      const hostRef = ref(host);
      const now = Date.now();
      const state = useProjectManagementState({
        projectId,
        host: hostRef,
        resolveText: text => text.fallback,
        formatScheduledDate: iso => {
          const parsed = new Date(iso);
          if (Number.isNaN(parsed.getTime())) return iso.slice(0, 10);
          return `${parsed.getMonth() + 1}月${parsed.getDate()}日`;
        },
        createTable: async name => {
          const filename = name.endsWith('.base') ? name : `${name}.base`;
          if (tables.some(item => item.name === filename)) {
            return {
              success: false,
              error: `同名文件已存在：${filename}`,
              userMessage: { key: 'workspace.duplicate', fallback: `同名文件已存在：${filename}` },
            };
          }
          const documentId = `tbl_new_${++createdSeq}`;
          tables.unshift({
            id: documentId,
            name: filename,
            total: 0,
            done: null,
            doing: null,
            waiting: null,
            updated: Date.now(),
            creator: 'base.creator.user',
          });
          return { success: true, data: { documentId } };
        },
        openDocument: async (id, name) => {
          location.hash = new URLSearchParams({ documentId: id, name }).toString();
        },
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
          label: (key: string) => readFallback(gridMessage(`base.management.${key}`)),
          creatorText: (key: string) => readFallback(gridMessage(key)),
          historyTime: (value: number | null | undefined) =>
            value == null ? '' : formatHistoryTime(value, { now, locale: 'zh-CN' }),
          historyDateTime: (value: number | null | undefined) =>
            value == null ? '' : formatHistoryDateTime(value, { locale: 'zh-CN' }),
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
}
