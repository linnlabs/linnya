import { h, shallowRef, type VNode } from 'vue';
import type { BaseGridColumn } from '../features/grid';
import { recordTitleColumn } from '../../shared/features/baseDocument/recordTitle';
import {
  BaseViewTabs,
  type BaseViewTabItem,
  type BaseViewTabKind,
  type BaseViewTabRenamePayload,
} from '../features/viewTabs';
import '../features/viewTabs/styles/baseViewTabs.css';

export interface DevViewTabsHarness {
  readonly activeViewType: () => BaseViewTabKind;
  readonly renderTabs: () => VNode;
}

/**
 * 开发验收页视图页签条状态：支持切换表格/看板/画廊、就地重命名、复制、删除与末尾新建。
 */
export function createDevViewTabsHarness(initialType: BaseViewTabKind): DevViewTabsHarness {
  let seq = 4;
  const viewsRef = shallowRef<readonly BaseViewTabItem[]>([
    { id: 'v_grid', name: '全部任务', type: 'grid' },
    { id: 'v_board', name: '状态看板', type: 'kanban' },
    { id: 'v_gallery', name: '素材画廊', type: 'gallery' },
  ]);
  const initialActive =
    initialType === 'kanban' ? 'v_board' : initialType === 'gallery' ? 'v_gallery' : 'v_grid';
  const activeIdRef = shallowRef<string>(initialActive);

  function activeViewType(): BaseViewTabKind {
    return viewsRef.value.find(v => v.id === activeIdRef.value)?.type ?? initialType;
  }

  function renderTabs(): VNode {
    return h(BaseViewTabs, {
      views: viewsRef.value,
      activeViewId: activeIdRef.value,
      onSelect: (id: string) => {
        activeIdRef.value = id;
      },
      onCreate: (kind: BaseViewTabKind) => {
        const id = `v_custom_${seq++}`;
        const prefix = kind === 'kanban' ? '看板' : kind === 'gallery' ? '画廊' : '表格';
        viewsRef.value = [...viewsRef.value, { id, name: `${prefix} ${seq - 1}`, type: kind }];
        activeIdRef.value = id;
      },
      onRename: (payload: BaseViewTabRenamePayload) => {
        viewsRef.value = viewsRef.value.map(v =>
          v.id === payload.viewId ? { ...v, name: payload.name } : v
        );
      },
      onDuplicate: (id: string) => {
        const orig = viewsRef.value.find(v => v.id === id);
        if (!orig) return;
        const copyId = `v_copy_${seq++}`;
        viewsRef.value = [...viewsRef.value, { id: copyId, name: `${orig.name} 副本`, type: orig.type }];
        activeIdRef.value = copyId;
      },
      onDelete: (id: string) => {
        if (viewsRef.value.length <= 1) return;
        const next = viewsRef.value.filter(v => v.id !== id);
        viewsRef.value = next;
        if (activeIdRef.value === id) {
          activeIdRef.value = next[0]?.id ?? '';
        }
      },
      onReorder: (ids: readonly string[]) => {
        const byId = new Map(viewsRef.value.map(v => [v.id, v] as const));
        const reordered = ids
          .map(id => byId.get(id))
          .filter((v): v is BaseViewTabItem => v !== undefined);
        if (reordered.length === viewsRef.value.length) {
          viewsRef.value = reordered;
        }
      },
    });
  }

  return { activeViewType, renderTabs };
}

/**
 * 在 `manyFields=1` 演示模式下返回全部 11 个正文列 ID，便于在 Electron 里实测多字段截断与高度自适配。
 */
export function resolveDevCardColumnIds(params: {
  readonly isAllTypes: boolean;
  readonly manyFields: boolean;
  readonly columns: readonly BaseGridColumn[];
  readonly excludeId: string | null;
  readonly defaultIds: readonly string[];
}): readonly string[] | undefined {
  if (!params.isAllTypes) return undefined;
  if (!params.manyFields) return params.defaultIds;
  const titleId = recordTitleColumn(params.columns, params.columns)?.id ?? null;
  return params.columns
    .filter(c => c.id !== titleId && c.id !== params.excludeId)
    .map(c => c.id);
}
