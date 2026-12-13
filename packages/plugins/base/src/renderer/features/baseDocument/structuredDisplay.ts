import { shallowRef } from 'vue';
import type { BaseCellPresentation, BaseRowWindow } from '../../../shared/definitions/rowWindow';
import {
  DEFAULT_GRID_CELL_EDITOR_REGISTRY,
  resolveCellEditorRegistration,
  type GridCellEditorRegistry,
  type GridCellEditorRegistration,
} from '../grid';

export function createStructuredDisplay(optionNames: () => ReadonlyMap<string, string>) {
  const generation = shallowRef(0);
  function choice(type: 'select' | 'status'): GridCellEditorRegistration {
    const base = resolveCellEditorRegistration(DEFAULT_GRID_CELL_EDITOR_REGISTRY, type);
    return {
      ...base,
      formatDisplay(value) {
        // 宿主给每个新选项分配稳定 ID。界面跟随字段的当前名称，写回仍使用原 ID。
        return (
          (typeof value === 'string' ? optionNames().get(value) : undefined) ??
          base.formatDisplay(value)
        );
      },
    };
  }
  const registry: GridCellEditorRegistry = {
    ...DEFAULT_GRID_CELL_EDITOR_REGISTRY,
    select: choice('select'),
    status: choice('status'),
  };
  return {
    registry,
    invalidateRelations() {
      generation.value++;
    },
    async read(
      load: (reloadTargets?: boolean) => Promise<BaseRowWindow>,
      onError: (error: unknown) => void
    ) {
      let loaded = generation.value;
      const page = await load();
      const refreshed = shallowRef(
        new Map<string, BaseRowWindow['rows'][number]['presentation']>()
      );
      function readRelation(rowId: string, column: string, original: BaseCellPresentation) {
        const current = generation.value;
        if (current !== loaded) {
          // 一窗共用一次重读，只有仍在显示的窗才发请求。目标变动不应打断另一格的草稿或滚动。
          loaded = current;
          void Promise.resolve()
            .then(() => load(true))
            .then(next => {
              if (generation.value === current)
                refreshed.value = new Map(next.rows.map(row => [row.rowId, row.presentation]));
            })
            .catch(error => {
              if (generation.value === current) onError(error);
            });
        }
        return refreshed.value.get(rowId)?.[column] ?? original;
      }
      // 标签、交付提示和复制文字随同一份投影刷新。只包装关系列，增量窗口仍缓存原始快照。
      const rows = page.rows.map(row => {
        if (!row.presentation) return row;
        let presentation: Record<string, BaseCellPresentation> | undefined;
        for (const [id, cell] of Object.entries(row.presentation)) {
          if (!cell.relationItems) continue;
          presentation ??= { ...row.presentation };
          presentation[id] = {
            sortKey: cell.sortKey,
            get text() { return readRelation(row.rowId, id, cell).text; },
            get relationItems() { return readRelation(row.rowId, id, cell).relationItems; },
          };
        }
        return presentation ? { ...row, presentation } : row;
      });
      return { ...page, rows };
    },
  };
}
