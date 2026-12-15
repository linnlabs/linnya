import type { UserFacingMessage } from '@app/schemas';
import { errorToString } from '@linnya/foundation';
import type { ProjectOverviewPageHost } from '@plugin/renderer/pluginContribution';
import type {
  CreateWorkspaceDocumentOutput,
  OperationResultWithData,
} from '@plugin/renderer/workspaceRuntime';
import {
  computed,
  ref,
  shallowRef,
  watch,
  type ComputedRef,
  type Ref,
  type ShallowRef,
} from 'vue';
import {
  managementChannel,
  managementPage,
  managementWindow,
  type ManagementWindow,
} from '../../../shared/features/projectManagement/messages';
import { baseFileType } from '../../../shared/manifest/basePlugin';
import { baseText } from '../localization/messages';
import {
  countsFromTables,
  emptyFilterCounts,
  isManagementFilter,
  presentTable,
  type ManagementFilter,
  type ManagementFilterCounts,
  type ManagementTable,
  type ManagementTask,
  type PresentedManagementTable,
} from './managementPresentation';
import {
  MANAGEMENT_WINDOW_BLOCK_SIZE,
  useManagementTaskWindow,
  type VirtualManagementTaskSlot,
} from './useManagementTaskWindow';

const EXTRA_COUNT_FILTERS = ['todo', 'review', 'canceled', 'other'] as const;

export type CreateProjectTableResult = OperationResultWithData<CreateWorkspaceDocumentOutput>;

export type CreateProjectTableOutcome =
  | { readonly ok: true; readonly documentId: string }
  | { readonly ok: false; readonly message: string };

export interface ProjectManagementStateOptions {
  readonly projectId: Ref<string>;
  readonly host: Ref<ProjectOverviewPageHost>;
  readonly resolveText: (text: ReturnType<typeof baseText>) => string;
  readonly resolveUserMessage?: (message: UserFacingMessage) => string;
  readonly formatScheduledDate: (isoDateTime: string) => string;
  readonly observeProject?: (projectId: string, refresh: () => void) => () => void;
  readonly openDocument?: (id: string, name: string, rowId?: string) => Promise<void>;
  readonly createTable?: (name: string) => Promise<CreateProjectTableResult>;
  readonly prefetchEnabled?: boolean;
}

export interface ProjectManagementStateResult {
  readonly ready: Ref<boolean>;
  readonly error: Ref<string>;
  readonly filter: Ref<ManagementFilter>;
  readonly counts: Ref<ManagementFilterCounts>;
  readonly tables: ComputedRef<readonly PresentedManagementTable[]>;
  readonly taskTotal: ComputedRef<number>;
  readonly physicalBodyHeight: ComputedRef<number>;
  readonly visibleSlots: ComputedRef<readonly VirtualManagementTaskSlot[]>;
  readonly viewportRef: ShallowRef<HTMLDivElement | null>;
  readonly canCreateTable: ComputedRef<boolean>;
  readonly setFilter: (value: string) => void;
  readonly setViewportElement: (el: HTMLDivElement | null) => void;
  readonly onViewportScroll: () => void;
  readonly onViewportWheel: (event: WheelEvent) => void;
  readonly open: (id: string, name: string, rowId?: string) => Promise<void>;
  readonly createTable: (name: string) => Promise<CreateProjectTableOutcome>;
  readonly refreshNow: () => Promise<void>;
  readonly isVisibleRangeLoaded: () => boolean;
}

/**
 * 项目管理页核心状态与窗口化编排（不直接依赖宿主全局端口，供正式页与 dev 调试台共用）：
 * - 全部使用 `op: 'tables'` + `op: 'window'`，不再拉取整页万行数组；
 * - 复用 `useManagementTaskWindow`（内部直接复用网格的 `RowWindowCache` 与算术虚拟滚动）；
 * - 切换筛选条件立即回到顶部并仅拉取新筛选的首屏窗口。
 */
export function useProjectManagementState(
  options: ProjectManagementStateOptions
): ProjectManagementStateResult {
  const ready = ref(false);
  const error = ref('');
  const filter = ref<ManagementFilter>('waiting');
  const rawTables = shallowRef<readonly ManagementTable[]>([]);
  const counts = shallowRef<ManagementFilterCounts>(emptyFilterCounts());
  const viewportRef = shallowRef<HTMLDivElement | null>(null);

  const dueDateCache = new Map<string, string>();
  let activeRefresh: (() => Promise<void>) | null = null;

  function formatDue(due: string | null): string | null {
    if (!due) return null;
    const cached = dueDateCache.get(due);
    if (cached !== undefined) return cached;
    // 截止列是日历日期，用本地零点解析，避免西时区把同一日期显示成前一天。
    const formatted = options.formatScheduledDate(`${due}T00:00:00`);
    dueDateCache.set(due, formatted);
    return formatted;
  }

  function formatAssignee(task: ManagementTask): string | null {
    if (!task.assignee) return null;
    return typeof task.assignee === 'object'
      ? options.resolveText(baseText(task.assignee.label))
      : task.assignee;
  }

  async function invokeTables(projectId: string): Promise<readonly ManagementTable[]> {
    const response = await options.host.value.invoke<unknown>(managementChannel, {
      op: 'tables',
      projectId,
    });
    if (!response.success) throw new Error(response.error);
    return managementPage.shape.tables.parse(response.data);
  }

  async function invokeWindow(
    projectId: string,
    targetFilter: ManagementFilter,
    start: number,
    limit: number
  ): Promise<ManagementWindow> {
    const response = await options.host.value.invoke<unknown>(managementChannel, {
      op: 'window',
      projectId,
      filter: targetFilter,
      start,
      limit,
    });
    if (!response.success) throw new Error(response.error);
    return managementWindow.parse(response.data);
  }

  const taskTotal = computed(() => counts.value[filter.value]);

  const taskWindow = useManagementTaskWindow({
    projectId: options.projectId,
    filter,
    totalRows: taskTotal,
    viewportRef,
    prefetchEnabled: options.prefetchEnabled,
    readWindow: async (targetFilter, start, limit) => {
      const data = await invokeWindow(options.projectId.value, targetFilter, start, limit);
      error.value = '';
      return data;
    },
    formatAssignee,
    formatDue,
    onWindowTotal: (targetFilter, total) => {
      if (counts.value[targetFilter] !== total) {
        counts.value = { ...counts.value, [targetFilter]: total };
      }
    },
    onError: err => {
      error.value = errorToString(err);
    },
  });

  watch(
    () => [options.projectId.value, options.host.value] as const,
    ([projectId], _prev, onCleanup) => {
      ready.value = false;
      rawTables.value = [];
      counts.value = emptyFilterCounts();
      error.value = '';
      filter.value = 'waiting';
      dueDateCache.clear();
      taskWindow.resetScrollToTop();

      let live = true;
      let loading = false;
      let dirty = false;
      let hasLoadedOnce = false;

      async function refresh(): Promise<void> {
        dirty = true;
        if (loading) return;
        loading = true;
        try {
          while (live && dirty) {
            dirty = false;
            const currentFilter = filter.value;
            const keepScrollPosition = hasLoadedOnce;
            const blockStart = keepScrollPosition
              ? Math.floor(taskWindow.visibleRange.value.first / MANAGEMENT_WINDOW_BLOCK_SIZE) *
                MANAGEMENT_WINDOW_BLOCK_SIZE
              : 0;
            const extraFilters = EXTRA_COUNT_FILTERS.filter(item => item !== currentFilter);

            const [nextTables, activeWin, ...extraWins] = await Promise.all([
              invokeTables(projectId),
              invokeWindow(projectId, currentFilter, blockStart, MANAGEMENT_WINDOW_BLOCK_SIZE),
              ...extraFilters.map(item => invokeWindow(projectId, item, 0, 1)),
            ]);
            if (!live) return;

            const fromTables = countsFromTables(nextTables);
            const nextCounts: ManagementFilterCounts = {
              ...emptyFilterCounts(),
              ...fromTables,
            };
            extraFilters.forEach((item, idx) => {
              const reply = extraWins[idx];
              if (reply) nextCounts[item] = reply.total;
            });
            nextCounts[currentFilter] = activeWin.total;

            rawTables.value = nextTables;
            counts.value = nextCounts;
            ready.value = true;
            error.value = '';
            hasLoadedOnce = true;

            // 只有在并发期间用户没有切换筛选时，才刷新当前筛选缓存并喂入预读块；
            // 若用户刚点了别的筛选，setFilter 已为新筛选重置过窗口缓存，不必重复清掉。
            if (filter.value === currentFilter) {
              taskWindow.resetCache({
                keepScrollPosition,
                primed: {
                  filter: currentFilter,
                  start: blockStart,
                  limit: MANAGEMENT_WINDOW_BLOCK_SIZE,
                  data: activeWin,
                },
              });
            }
          }
        } catch (err) {
          if (live) error.value = errorToString(err);
        } finally {
          loading = false;
        }
      }

      activeRefresh = refresh;
      const stop = options.observeProject?.(projectId, () => {
        void refresh();
      });
      void refresh();

      onCleanup(() => {
        live = false;
        if (activeRefresh === refresh) activeRefresh = null;
        stop?.();
      });
    },
    { immediate: true }
  );

  // 分段标签只回传字符串，按已知筛选项收窄后再写入，并立即重置滚动位置与窗口缓存。
  function setFilter(value: string): void {
    if (!isManagementFilter(value) || value === filter.value) return;
    filter.value = value;
    taskWindow.resetCache({ keepScrollPosition: false });
  }

  function setViewportElement(el: HTMLDivElement | null): void {
    viewportRef.value = el;
  }

  async function open(id: string, name: string, rowId?: string): Promise<void> {
    if (!options.openDocument) return;
    try {
      await options.openDocument(id, name, rowId);
    } catch (err) {
      error.value = errorToString(err);
    }
  }

  const canCreateTable = computed(() => Boolean(options.createTable));

  async function createTable(rawName: string): Promise<CreateProjectTableOutcome> {
    if (!options.createTable) {
      return { ok: false, message: '当前环境不支持新建表。' };
    }
    const trimmed = rawName.trim();
    if (!trimmed) {
      return { ok: false, message: '请输入表名。' };
    }
    try {
      const result = await options.createTable(trimmed);
      if (!result.success) {
        const message = result.userMessage
          ? (options.resolveUserMessage?.(result.userMessage) ??
            result.userMessage.fallback ??
            result.error)
          : result.error;
        return { ok: false, message };
      }
      const displayName = trimmed.endsWith(baseFileType.extension)
        ? trimmed
        : `${trimmed}${baseFileType.extension}`;
      await open(result.data.documentId, displayName);
      if (activeRefresh) void activeRefresh();
      return { ok: true, documentId: result.data.documentId };
    } catch (err) {
      return { ok: false, message: errorToString(err) };
    }
  }

  const tables = computed(() => rawTables.value.map(presentTable));

  return {
    ready,
    error,
    filter,
    counts,
    tables,
    taskTotal,
    physicalBodyHeight: taskWindow.physicalBodyHeight,
    visibleSlots: taskWindow.visibleSlots,
    viewportRef,
    canCreateTable,
    setFilter,
    setViewportElement,
    onViewportScroll: taskWindow.onViewportScroll,
    onViewportWheel: taskWindow.onViewportWheel,
    open,
    createTable,
    refreshNow: async () => {
      if (activeRefresh) await activeRefresh();
    },
    isVisibleRangeLoaded: taskWindow.isVisibleRangeLoaded,
  };
}
