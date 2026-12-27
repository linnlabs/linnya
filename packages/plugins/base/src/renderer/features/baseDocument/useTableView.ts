import { showWorkspaceNotification } from '@plugin/renderer/workspaceRuntime';
import { claimantName, DEFAULT_BLOCK_SIZE, DEFAULT_MAX_CACHED_BLOCKS } from '../grid';
import { createTaskPort } from '../rowWindowTransport/tasks';
import { readRowsByQuery } from '../rowWindowTransport/queryRowReader';
import { useGenerationModels } from './generationModels';
import { useLocalization } from '@app/localization';
import { gridMessage } from '../localization/messages';
import { gridResources } from './gridResources';
import type { BaseColumnChangeResult } from '../../../shared/definitions/columnOperations';
import type { ViewSettings } from '../../../shared/features/baseDocument/layout';
import { useViewSettings } from './useViewSettings';
import { createStructuredDisplay } from './structuredDisplay';
import { computed, onScopeDispose, shallowRef, watch } from 'vue';
import { createWindowUpdates } from './windowUpdates';
import { errorToString } from '@linnya/foundation';
import { useTableNotifications } from './useTableNotifications';
import type {
  BaseRowWindowSource,
  BaseRowQuery,
  BaseTableChange,
  BaseRowChange,
  BaseCellWrite,
} from '../../../shared/definitions/rowWindow';
import { viewProjection } from '../../../shared/features/baseDocument/viewProjection';
import { gridColumns } from './gridColumns';
import { createBaseRendererRowSource } from '../rowWindowTransport';
import type { BaseGridColumn } from '../grid';
import { openedTable } from './openedTable';
import { rowQueryKey, servingFirstWindow, tableTaskKey, viewRowQuery } from './firstWindow';
import { claimEndNotice } from '../../../shared/features/tasks/claimEndNotice';

export interface PendingStatusChange {
  readonly claimant: string;
  readonly batchCount?: number;
  /** 新状态名；清空状态时为空串。 */
  readonly status: string;
  /** 确认时带上是否同时停掉原对话当前的回复；取消时传 null。 */
  readonly resolve: (choice: { readonly stopActiveRun: boolean } | null) => void;
}

export function useTableView() {
  const { t } = useLocalization();
  const makeResources = () => gridResources(
    key => t(gridMessage(key)),
    message => showWorkspaceNotification(message, 'error')
  );
  const generation = useGenerationModels();
  // 各页面独立接纳更新，否则同文档的另一页面可能在本页编辑期间替换布局。
  // 宿主按文档身份挂载页面，切换时先关闭旧会话、打开新文档，完成后才换下旧页面。
  // 期间共享的 openedTable 会先变成 null 再变成下一张表；本页只接纳自己这张表的重新打开，
  // 否则旧页面会在被换下前空白一帧，或用下一张表的数据重建一次网格。
  const document = shallowRef(openedTable.value);
  watch(openedTable, value => {
    if (value && value.documentId === document.value?.documentId) document.value = value;
  });

  const taskContext = computed<{
    readonly key: string;
    readonly connection: ReturnType<typeof createTaskPort>;
  } | undefined>(previous => {
    const doc = document.value;
    const key = doc && tableTaskKey(doc.documentId, doc.layout);
    if (!doc || !key) return;
    if (previous?.key === key) return previous;
    // 行块跨布局版本保留时，按行身份存放的任务状态也要随窗口保留。
    return {
      key,
      connection: createTaskPort(DEFAULT_BLOCK_SIZE * DEFAULT_MAX_CACHED_BLOCKS, doc.layout.taskTarget),
    };
  });
  function statusOption(request: BaseCellWrite) {
    return document.value?.layout.columns
      .find(col => col.columnId === request.columnId)
      ?.options?.find(o => o.id === request.value);
  }
  // 确认框里“同时停下”的选择按行和版本暂存，紧接着的写格取走它；没经过确认框的结束领取不停答。
  const stopChoices = new Map<string, boolean>();
  const choiceKey = (request: BaseCellWrite) => `${request.rowId}:${request.expectedVersion}`;
  const rowSource = createBaseRendererRowSource(request => {
    if (document.value?.documentId !== request.containerId) return;
    const projectId = taskContext.value?.connection.revocationProject(request);
    if (!projectId) return;
    const option = statusOption(request);
    const stopActiveRun = stopChoices.get(choiceKey(request)) ?? false;
    stopChoices.delete(choiceKey(request));
    return {
      projectId,
      notice: claimEndNotice(
        request.rowId,
        option ? { kind: 'status', label: option.name } : { kind: 'cleared' }
      ),
      stopActiveRun,
    };
  }, async changes => {
    const doc = document.value;
    const target = doc?.layout.taskTarget;
    if (!target || !changes.length || changes.some(c => c.containerId !== doc.documentId || c.columnId !== target.statusId)) return null;
    pendingStatusChange.value?.resolve(null);
    const choice = await new Promise<{ readonly stopActiveRun: boolean } | null>(resolve => {
      pendingStatusChange.value = { claimant: '', status: '', batchCount: changes.length, resolve };
    });
    pendingStatusChange.value = null;
    if (!choice) return null;
    return changes.map(change => {
      const option = statusOption(change);
      return { projectId: target.projectId, id: change.rowId, expectedRevision: change.expectedVersion,
        notice: claimEndNotice(change.rowId, option ? { kind: 'status', label: option.name } : { kind: 'cleared' }),
        stopActiveRun: choice.stopActiveRun };
    });
  });
  // 人直接改状态格或拖动看板卡片时，若对话正领着这条任务且新状态离开进行中，先确认再写：
  // 改状态会结束领取，和“放回待办 / 取消任务”按钮是同一件事，不能悄悄发生。
  const pendingStatusChange = shallowRef<PendingStatusChange | null>(null);
  const transport: typeof rowSource = {
    ...rowSource,
    async confirmCellWrite(request) {
      const doc = document.value;
      const target = doc?.documentId === request.containerId ? doc.layout.taskTarget : undefined;
      const task =
        target?.statusId === request.columnId
          ? taskContext.value?.connection.taskAt(request.rowId, request.expectedVersion)
          : undefined;
      const claimant = task && claimantName(task, key => t(gridMessage(key)));
      if (!claimant) return true;
      const option = statusOption(request);
      if (option?.category === 'doing') return true;
      pendingStatusChange.value?.resolve(null);
      const choice = await new Promise<{ readonly stopActiveRun: boolean } | null>(resolve => {
        pendingStatusChange.value = { claimant, status: option?.name ?? '', resolve };
      });
      pendingStatusChange.value = null;
      if (!choice) return false;
      stopChoices.set(choiceKey(request), choice.stopActiveRun);
      return true;
    },
  };

  const { save, filterDraft } = useViewSettings(async (id, revision) => {
    if (document.value?.documentId === id && document.value.layout.revision < revision)
      await reloadLayout();
  });
  const optionNames = computed(
    () =>
      new Map(
        document.value?.layout.columns.flatMap(col =>
          (col.options ?? []).map(option => [option.id, option.name] as const)
        )
      )
  );
  const display = createStructuredDisplay(() => optionNames.value);
  const selected = shallowRef<string>();
  const windowRevision = shallowRef(0);
  const reviewRevision = shallowRef(0);
  const tabs = computed(() => document.value?.layout.views ?? []);
  const selectedView = computed(() => {
    const layout = document.value?.layout;
    if (!layout) return;
    return viewProjection(
      layout,
      tabs.value.some(view => view.id === selected.value) ? selected.value : undefined
    );
  });
  const rowQuery = computed<{
    readonly key: string;
    readonly query: BaseRowQuery;
    /** 本次查询的行数与窗口读取；页面第一份查询与打开时的预读一致时，先交出预读结果。 */
    readonly reads: BaseRowWindowSource;
    readonly updates: ReturnType<typeof createWindowUpdates>;
    readonly groupDocuments: Set<string>;
    readonly listeners: Set<(change: BaseRowChange) => void>;
  } | undefined>(previous => {
    const doc = document.value;
    if (!doc) return;
    const containerId = doc.documentId;
    const view = selectedView.value?.view;
    const key = rowQueryKey(containerId, view, taskContext.value?.key);
    if (previous?.key === key) return previous;
    // 只有页面的第一份查询能用预读：之后换视图再换回来，预读的结果已经过时。
    const first = !previous && doc.firstWindow?.key === key ? doc.firstWindow : undefined;
    const reads = first ? servingFirstWindow(transport, first) : transport;
    return {
      key,
      query: viewRowQuery(containerId, view, first?.asOf ?? Date.now()),
      reads,
      updates: createWindowUpdates(reads),
      groupDocuments: new Set<string>(),
      listeners: new Set<(change: BaseRowChange) => void>(),
    };
  });
  const projection = computed(() => {
    const doc = document.value;
    const selectedLayout = selectedView.value;
    const rows = rowQuery.value;
    if (!doc || !selectedLayout || !rows) return null;
    const { layout, documentId: containerId } = doc;
    const resources = makeResources();
    const { view, columns: bindings } = selectedLayout;
    const tasks = taskContext.value?.connection;
    // 编辑中只替换已提交的选项。更换整个数据源会让网格取消当前草稿。
    const optionUpdates = shallowRef(
      new Map<string, NonNullable<BaseColumnChangeResult['options']>>()
    );
    const { columns, hiddenColumns } = gridColumns(layout, bindings, view);
    const tableLayoutColumns = gridColumns(layout, layout.columns, view).columns;
    const withOptionUpdates = (source: readonly BaseGridColumn[]) =>
      source.map(col => {
        const options = optionUpdates.value.get(col.id);
        return options ? { ...col, options } : col;
      });
    const liveColumns = () => withOptionUpdates(columns);
    const liveTableColumns = () => withOptionUpdates(tableLayoutColumns);
    const { query, reads, updates, listeners, key: queryKey } = rows;
    function reportReadError(error: unknown) {
      if (rowQuery.value === rows) showWorkspaceNotification(errorToString(error), 'error');
    }
    const filter = query.filter;
    const filtersRows =
      filter &&
      ('conditions' in filter
        ? filter.conditions.length > 0
        : filter.kind === 'any' ||
          filter.terms.length > 0 ||
          Boolean(filter.relativeDates?.length));
    const relationGroup = layout.columns.find(
      col => col.type === 'relation' && col.columnId === view?.group?.columnId
    )?.columnId;
    // 按当前视图读：筛选、排序、查询时刻、日期分组粒度换成当前视图的，分组键、窗口和列保留调用方传的。
    const viewQuery = (input: BaseRowQuery) => ({ ...input, ...query });
    const { groups, find } = transport;
    const source: BaseRowWindowSource = {
      ...transport,
      taskStatusId: layout.taskTarget?.statusId,
      generation: {
        ...transport.generation,
        configure(request) {
          const previous = layout.columns.find(
            col => col.columnId === request.columnId
          )?.generation;
          return transport.generation.configure({
            ...request,
            settings: generation.settingsFromForm(request.settings, previous?.settings),
          });
        },
      },
      columnOperations: {
        ...transport.columnOperations,
        async apply(request) {
          const result = await transport.columnOperations.apply(
            request.kind === 'create' && request.generation
              ? { ...request, generation: generation.settingsFromForm(request.generation) }
              : request
          );
          if (result.ok && result.result.options) {
            optionUpdates.value = new Map(optionUpdates.value).set(
              result.result.columnId,
              result.result.options
            );
          }
          return result;
        },
      },
      subscribe(_id, listener) {
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      },
      layoutTarget: { viewId: view?.id ?? null, expectedLayoutRevision: layout.revision },
      statistics: (input, columnIds) => transport.statistics(viewQuery(input), columnIds),
      async groups(input, columnId) {
        try {
          const result = await groups(viewQuery(input), columnId);
          if (columnId === relationGroup) {
            // 折叠组也有标题，即使当前窗口没有加载组内的任何行。
            rows.groupDocuments.clear();
            for (const { key } of result.groups) {
              if (key && typeof key === 'object' && key.kind === 'document')
                rows.groupDocuments.add(key.id);
            }
          }
          return result;
        } catch (error) {
          reportReadError(error);
          throw error;
        }
      },
      find: find && ((input, search) => find(viewQuery(input), search)),
      async count(input) {
        try {
          return await reads.count(viewQuery(input));
        } catch (e) {
          reportReadError(e);
          if (view?.type === 'grid' || !view) throw e;
          return 0;
        }
      },
      async readWindow(request) {
        try {
          const page = await display.read(
            reloadTargets => updates.read({ ...request, ...viewQuery(request) }, reloadTargets),
            reportReadError
          );
          return tasks ? tasks.accept(page) : page;
        } catch (e) {
          reportReadError(e);
          throw e;
        }
      },
      async locate(request, rowId) {
        try {
          return await transport.locate(viewQuery(request), rowId);
        } catch (e) {
          reportReadError(e);
          return null;
        }
      },
    };
    return {
      groupDocuments: relationGroup ? rows.groupDocuments : undefined,
      refresh(change: BaseTableChange) {
        const samePositions = updates.invalidate(change);
        if (change.rows?.length && (query.sorts.length || (samePositions && !filtersRows))) {
          // 同一事务改到的每条记录都要通知订阅者（详情按行订阅）；窗口重读由网格订阅者自行合并。
          for (const row of change.rows) for (const notify of listeners) notify(row);
        } else windowRevision.value++;
      },
      actionTarget: {
        containerId,
        revision: layout.revision,
        view,
        columns: gridColumns(layout, layout.columns).columns,
      },
      autoCover: layout.columns.find(c => c.type === 'image')?.columnId,
      id: view?.id,
      view,
      saveSettings: (patch: ViewSettings) =>
        save(containerId, view?.id ?? null, layout.revision, patch),
      revision: layout.revision,
      get columns() {
        return liveColumns();
      },
      get tableColumns() {
        return liveTableColumns();
      },
      rowHeight: view?.rowHeight ?? 36,
      table: {
        source,
        ...resources,
        tasks: tasks?.port,
        generationAvailability: generation.availability,
        rowQueryKey: queryKey,
        ...query,
        hiddenColumns,
        columnIds: columns.map(c => c.id),
        statistics: view?.statistics,
        groupColumnId: view?.group?.columnId,
        invalidReferences: view?.invalidReferences,
      },
    };
  });
  watch(projection, (_, previous) => previous?.table.closeImageCatalog());
  onScopeDispose(() => projection.value?.table.closeImageCatalog());
  const { reloadLayout, setEditing } = useTableNotifications(
    document,
    change => projection.value?.refresh(change),
    renamed => {
      display.invalidateRelations(renamed);
      const grouped = projection.value?.groupDocuments;
      if (grouped && (!renamed || renamed.some(id => grouped.has(id)))) windowRevision.value++;
    },
    () => {
      projection.value?.refresh({ rows: null, definitionChanged: true, relationTargetsChanged: false });
    },
    id => taskContext.value?.connection.reviewsDocument(id) ?? false,
    () => {
      reviewRevision.value++;
    }
  );
  return {
    pendingStatusChange,
    openModelSettings: generation.openSettings,
    reloadLayout,
    tabs,
    selected,
    projection,
    // 跳转到某条记录时由本页自己的打开请求带入，不读共享状态，避免旧页面按下一张表的行打开详情。
    openedRowId: computed(() => document.value?.rowId),
    windowRevision,
    reviewRevision,
    setEditing(active: boolean) {
      if (!active) projection.value?.table.closeImageCatalog();
      setEditing(active);
    },
    // 按给定查询读的入口：详情、文件列扫描等要自己定查询的读取走这里，不经过上面按当前视图读的 source。
    tableRows: readRowsByQuery({
      ...transport,
      readWindow: request =>
        display.read(
          () => transport.readWindow(request),
          e => {
            showWorkspaceNotification(errorToString(e), 'error');
          }
        ),
    }),
    editorRegistry: display.registry,
    toolbarFilter: computed(() => {
      const draft = filterDraft.value,
        table = projection.value;
      return draft &&
        draft.containerId === table?.table.containerId &&
        draft.viewId === (table.id ?? null)
        ? draft.filter
        : table?.view?.filter;
    }),
  };
}
