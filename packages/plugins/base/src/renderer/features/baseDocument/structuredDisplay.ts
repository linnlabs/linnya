import { reactive, shallowRef } from 'vue';
import type { BaseRowWindow } from '../../../shared/definitions/rowWindow';
import {
  DEFAULT_GRID_CELL_EDITOR_REGISTRY,
  resolveCellEditorRegistration,
  type GridCellEditorRegistry,
  type GridCellEditorRegistration,
} from '../grid';

export function createStructuredDisplay(optionNames: () => ReadonlyMap<string, string>) {
  // 展示状态跟窗口里的原值实例一起淘汰，编辑和复制仍能取到完整的原值。
  // Vue 的集合按同一身份查找原值和组件接收到的代理，两个入口共享行投影。
  const labels = reactive(new WeakMap<object, () => string>());
  const generation = shallowRef(0);
  function registration(
    type: 'relation' | 'image' | 'assignee' | 'recurrence'
  ): GridCellEditorRegistration {
    const base = resolveCellEditorRegistration(DEFAULT_GRID_CELL_EDITOR_REGISTRY, type);
    return {
      ...base,
      formatDisplay(value, context) {
        const label = value && typeof value === 'object' ? labels.get(value) : undefined;
        return label ? label() : (context?.presentationText ?? base.formatDisplay(value, context));
      },
    };
  }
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
    relation: registration('relation'),
    image: registration('image'),
    assignee: registration('assignee'),
    recurrence: registration('recurrence'),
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
      function readRelation(rowId: string, column: string, original: string) {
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
        return refreshed.value.get(rowId)?.[column]?.text ?? original;
      }
      for (const row of page.rows)
        for (const [id, cell] of Object.entries(row.presentation ?? {})) {
          const value = row.cells[id];
          if (value && typeof value === 'object') {
            labels.set(
              value,
              'kind' in value && value.kind === 'relation'
                ? () => readRelation(row.rowId, id, cell.text)
                : () => cell.text
            );
          }
        }
      return page;
    },
  };
}
