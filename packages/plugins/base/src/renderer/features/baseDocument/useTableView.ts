import { createStructuredDisplay } from './structuredDisplay';
import { computed, onMounted, onScopeDispose, shallowRef } from 'vue';
import { errorToString } from '@linnya/foundation';
import { subscribeWorkspaceMutations } from '@plugin/renderer/workspaceRuntime';
import type { BaseRowWindowSource, BaseRowQuery } from '../../../shared/definitions/rowWindow';
import { viewProjection } from '../../../shared/features/baseDocument/viewProjection';
import { BASE_GRID_DEFAULT_COLUMN_WIDTH } from '../grid';
import { createBaseRendererRowSource, subscribeRelationTargetChanges } from '../rowWindowTransport';
import { openedTable, readTableLayout } from './openedTable';

export function useTableView(transport: BaseRowWindowSource = createBaseRendererRowSource()) {
  const optionNames = computed(
    () =>
      new Map(
        openedTable.value?.layout.columns.flatMap(col =>
          (col.options ?? []).map(option => [option.id, option.name] as const)
        )
      )
  );
  const display = createStructuredDisplay(() => optionNames.value);
  const selected = shallowRef<string>();
  const reloadError = shallowRef('');
  let stop: (() => void) | undefined;
  let generation = 0;
  let stopTargetChanges: (() => void) | undefined;
  onMounted(() => {
    stopTargetChanges = subscribeRelationTargetChanges(display.invalidateRelations);
    stop = subscribeWorkspaceMutations(async event => {
      const doc = openedTable.value;
      if (!doc) return;
      if (event.type !== 'workspace.document.updated') {
        // 目标表或其父目录进出回收站时，来源行版本没变，窗口仍需重新解析引用状态。
        if (
          event.type === 'workspace.node.deleted' ||
          event.type === 'workspace.node.transferred' ||
          event.type === 'workspace.node.created'
        )
          display.invalidateRelations();
        return;
      }
      // 副本和原表可以共用字段，另一张表提交的结构修改也可能改变当前投影。
      if (
        event.documentId !== doc.documentId &&
        (event.nodeType !== 'base' || doc.layout.revision === 0)
      )
        return;
      const documentId = doc.documentId,
        request = ++generation;
      try {
        const layout = await readTableLayout(documentId);
        if (
          request === generation &&
          openedTable.value?.documentId === documentId &&
          layout.revision >= openedTable.value.layout.revision
        ) {
          openedTable.value = { documentId, layout };
          reloadError.value = '';
        }
      } catch (error) {
        if (request === generation) reloadError.value = errorToString(error);
      }
    });
  });
  onScopeDispose(() => {
    generation++;
    stop?.();
    stopTargetChanges?.();
  });
  const tabs = computed(
    () => openedTable.value?.layout.views.map(v => ({ id: v.id, label: v.name })) ?? []
  );
  const projection = computed(() => {
    const doc = openedTable.value;
    if (!doc) return null;
    const { layout, documentId: containerId } = doc;
    const { view, columns: bindings } = viewProjection(
      layout,
      tabs.value.some(v => v.id === selected.value) ? selected.value : undefined
    );
    const widths = new Map(view?.visibleColumns.map(c => [c.columnId, c.width]));
    const columns = bindings.map(col => ({
      id: col.columnId,
      label: col.label ?? col.columnId,
      type: col.type,
      width: widths.get(col.columnId) ?? BASE_GRID_DEFAULT_COLUMN_WIDTH,
    }));
    const query = { containerId, sorts: view?.order.sorts ?? [], filter: view?.filter };
    const viewQuery = (input: BaseRowQuery) => ({ ...input, ...query });
    const { groups, find } = transport;
    // 一次投影持有固定查询和错误状态。换视图后旧窗口的迟到响应不能覆盖新视图。
    const error = shallowRef('');
    const source: BaseRowWindowSource = {
      ...transport,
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
          return await display.read(
            () => transport.readWindow({ ...request, ...query }),
            e => {
              error.value = errorToString(e);
            }
          );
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
      id: view?.id,
      invalidReferences: view?.invalidReferences ?? [],
      revision: layout.revision,
      columns,
      rowHeight: view?.rowHeight ?? 36,
      table: { source, containerId, columnIds: columns.map(c => c.id), sorts: query.sorts },
      error,
    };
  });
  const error = computed(() => reloadError.value || projection.value?.error.value);
  return { tabs, selected, projection, error, editorRegistry: display.registry };
}
