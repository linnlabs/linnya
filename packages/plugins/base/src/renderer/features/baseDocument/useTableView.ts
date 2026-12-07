import { DEFAULT_BLOCK_SIZE, DEFAULT_MAX_CACHED_BLOCKS } from '../grid';
import { createTaskPort } from '../rowWindowTransport/tasks';
import { useGenerationModels } from './generationModels';
import { useLocalization } from '@app/localization';
import { gridMessage } from '../localization/messages';
import { gridResources } from './gridResources';
import type { ViewSettings } from '../../../shared/features/baseDocument/layout';
import { useViewSettings } from './useViewSettings';
import { createStructuredDisplay } from './structuredDisplay';
import { computed, shallowRef, watch } from 'vue';
import { createWindowUpdates } from './windowUpdates';
import { errorToString } from '@linnya/foundation';
import { useTableNotifications } from './useTableNotifications';
import type {
  BaseRowWindowSource,
  BaseRowQuery,
  BaseTableChange,
  BaseRowChange,
} from '../../../shared/definitions/rowWindow';
import { viewProjection } from '../../../shared/features/baseDocument/viewProjection';
import { gridColumns } from './gridColumns';
import { createBaseRendererRowSource } from '../rowWindowTransport';
import { openedTable } from './openedTable';

export function useTableView() {
  const { t } = useLocalization();
  const actionError = shallowRef('');
  const undo = shallowRef<{ containerId: string; changeId: string } | null>(null);
  const resources = gridResources(
    key => t(gridMessage(key)),
    message => {
      actionError.value = message;
    }
  );
  const transport = createBaseRendererRowSource();
  const generation = useGenerationModels(transport.generation);
  // 各页面独立接纳更新，否则同文档的另一页面可能在本页编辑期间替换布局。
  const document = shallowRef(openedTable.value);
  watch(openedTable, value => {
    document.value = value;
  });

  const { save, saveError, filterDraft } = useViewSettings(async (id, revision) => {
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
  const tabs = computed(
    () => document.value?.layout.views.map(v => ({ id: v.id, label: v.name })) ?? []
  );
  const projection = computed(() => {
    const doc = document.value;
    if (!doc) return null;
    const { layout, documentId: containerId } = doc;
    const { view, columns: bindings } = viewProjection(
      layout,
      tabs.value.some(v => v.id === selected.value) ? selected.value : undefined
    );
    const tasks = layout.taskTable
      ? createTaskPort(DEFAULT_BLOCK_SIZE * DEFAULT_MAX_CACHED_BLOCKS)
      : undefined;
    const { columns, hiddenColumns } = gridColumns(layout, bindings, view);
    const query = { containerId, sorts: view?.order.sorts ?? [], filter: view?.filter };
    const filter = query.filter;
    const filtersRows =
      filter &&
      ('conditions' in filter
        ? filter.conditions.length > 0
        : filter.kind === 'any' || filter.terms.length > 0);
    const viewQuery = (input: BaseRowQuery) => ({ ...input, ...query });
    const { groups, find } = transport;
    // 一次投影持有固定查询和错误状态。换视图后旧窗口的迟到响应不能覆盖新视图。
    const error = shallowRef('');
    const updates = createWindowUpdates(transport);
    const listeners = new Set<(change: BaseRowChange) => void>();
    const source: BaseRowWindowSource = {
      ...transport,
      generation: generation.operations,
      columnOperations: {
        ...transport.columnOperations,
        async apply(request) {
          const result = await transport.columnOperations.apply(request);
          if (result.ok)
            undo.value =
              request.kind === 'remove' && result.result.changeId
                ? { containerId, changeId: result.result.changeId }
                : null;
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
      groups: groups && ((input, columnId) => groups(viewQuery(input), columnId)),
      find: find && ((input, search) => find(viewQuery(input), search)),
      async count(input) {
        try {
          return await transport.count(viewQuery(input));
        } catch (e) {
          error.value = errorToString(e);
          return 0;
        }
      },
      async readWindow(request) {
        try {
          const page = await display.read(
            reloadTargets =>
              reloadTargets
                ? transport.readWindow({ ...request, ...query })
                : updates.read({ ...request, ...query }),
            e => {
              error.value = errorToString(e);
            }
          );
          return tasks ? tasks.accept(page) : page;
        } catch (e) {
          error.value = errorToString(e);
          throw e;
        }
      },
      async locate(request, rowId) {
        try {
          return await transport.locate(viewQuery(request), rowId);
        } catch (e) {
          error.value = errorToString(e);
          return null;
        }
      },
    };
    return {
      refresh(change: BaseTableChange) {
        const samePositions = updates.invalidate(change);
        if (change.rows?.length && (query.sorts.length || (samePositions && !filtersRows))) {
          // 排序窗口本身按一次通知重排；手动窗口只让命中行对应的缓存块失效。
          const rows = query.sorts.length ? change.rows.slice(0, 1) : change.rows;
          for (const row of rows) for (const notify of listeners) notify(row);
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
      columns,
      rowHeight: view?.rowHeight ?? 36,
      table: {
        source,
        ...resources,
        tasks: tasks?.port,
        generationAvailability: generation.availability,
        ...query,
        hiddenColumns,
        columnIds: columns.map(c => c.id),
        groupColumnId: view?.group?.columnId,
        invalidReferences: view?.invalidReferences,
      },
      error,
    };
  });
  const { reloadLayout, reloadError, setEditing } = useTableNotifications(
    document,
    change => projection.value?.refresh(change),
    display.invalidateRelations,
    () => {
      windowRevision.value++;
    }
  );
  const error = computed(() => reloadError.value || projection.value?.error.value);
  return {
    openModelSettings: generation.openSettings,
    tabs,
    selected,
    projection,
    windowRevision,
    setEditing,
    error,
    // 详情分别使用视图查询与全表查询，后者用于解析被当前筛选排除的引用。
    detailSource: {
      ...transport,
      readWindow: (request: Parameters<typeof transport.readWindow>[0]) =>
        display.read(
          () => transport.readWindow(request),
          e => {
            actionError.value = errorToString(e);
          }
        ),
    },
    editorRegistry: display.registry,
    actionError: computed(() => actionError.value || saveError.value),
    toolbarFilter: computed(() => {
      const draft = filterDraft.value,
        table = projection.value;
      return draft &&
        draft.containerId === table?.table.containerId &&
        draft.viewId === (table.id ?? null)
        ? draft.filter
        : table?.view?.filter;
    }),
    pendingUndo: computed(() =>
      undo.value?.containerId === document.value?.documentId ? undo.value : null
    ),
    async undoRemove() {
      const target = undo.value;
      const doc = document.value;
      if (!doc || !target || target.containerId !== doc.documentId) return;
      try {
        const result = await transport.columnOperations.apply({
          ...target,
          kind: 'undo',
          expectedLayoutRevision: doc.layout.revision,
        });
        if (!result.ok) throw new Error(result.message);
        undo.value = null;
        actionError.value = '';
      } catch (error) {
        actionError.value = errorToString(error);
      }
    },
  };
}
