import type {
  BaseColumnMutation,
  BaseColumnOperations,
  BaseColumnPreview,
  BaseRowQuery,
  BaseRowWindowSource,
  BaseViewLayoutTarget,
} from '@plugin/base/shared';
import { computed, effectScope, ref } from 'vue';
import type { GridColumnSettingCommand } from '../definitions/columnMenuTypes';
import { defaultGridMessageTranslate } from '../definitions/gridMessages';
import type { BaseGridColumn, BaseGridRelationTargetTable } from '../definitions/gridTypes';
import { buildColumnMenuOptions } from '../functions/columnMenuOptions';
import { useGridColumnMenu } from '../orchestration/useGridColumnMenu';
import { clearTableUndoHistory, useTableUndoHistory } from '../orchestration/useTableUndoHistory';

/**
 * 列头菜单测试用的数据源：记下每次写入，布局版本逐次加一。只给测试用，生产代码不引用。
 */
export function createColumnOpsHarness(overrides?: Partial<BaseColumnOperations>) {
  const applied: BaseColumnMutation[] = [];
  let revision = 3;
  let previewCalls = 0;

  const columnOperations: BaseColumnOperations = {
    // 批量建列按单列新建逐条记进 applied，测试可以照常核对每一列的规格；整批只升一次版本。
    createMany: async request => {
      revision += 1;
      const columns = request.columns.map((spec, index) => {
        applied.push({
          ...spec,
          kind: 'create',
          containerId: request.containerId,
          expectedLayoutRevision: request.expectedLayoutRevision,
        });
        return { columnId: `c_new_${index + 1}`, name: spec.name };
      });
      return { ok: true, result: { columns, revision } };
    },
    listTags: async () => [{ id: 'tag_1', name: '任务' }],
    previewType: async req => {
      previewCalls += 1;
      const preview: BaseColumnPreview = {
        expectedLayoutRevision: revision,
        definitionRevision: previewCalls,
        impactKey: `impact_${previewCalls}`,
        type: req.type,
        affected: previewCalls === 1 ? 12 : 15,
        cleared: previewCalls === 1 ? 2 : 3,
        samples: [{ object: { kind: 'record', id: 'r0' }, from: '面议', to: null }],
      };
      return { ok: true, result: preview };
    },
    apply: async req => {
      applied.push(req);
      revision += 1;
      if (req.kind === 'undo') {
        return { ok: true, result: { columnId: 'c1', revision, changeId: null } };
      }
      return {
        ok: true,
        result: {
          columnId: req.kind === 'create' ? 'c_new' : req.columnId,
          revision,
          changeId: `chg_${applied.length}`,
          ...(req.kind === 'confirm' && {
            column: { columnId: req.columnId, type: req.type, ...(req.taskRole && { taskRole: req.taskRole }) },
          }),
        },
      };
    },
    ...overrides,
  };

  const source: BaseRowWindowSource = {
    layoutTarget: { viewId: 'v1', expectedLayoutRevision: revision },
    columnOperations,
    operations: {
      addRow: async () => ({ ok: true, result: { rowId: 'r_new', version: 1 } }),
      deleteRow: async req => ({ ok: true, result: { rowId: req.rowId, version: 2 } }),
      moveRow: async req => ({ ok: true, result: { rowId: req.rowId, version: 2 } }),
      writeCells: async () => ({ ok: true, result: [] }),
      saveViewColumns: async () => ({ ok: true, result: { viewId: 'v1', revision: ++revision } }),
    },
    readWindow: async () => ({ start: 0, rows: [], nextCursor: null }),
    count: async () => 0,
    locate: async () => null,
    subscribe: () => () => {},
    writeCell: async req => ({
      ok: true,
      result: { rowId: req.rowId, columnId: req.columnId, version: req.expectedVersion + 1 },
    }),
  };

  return {
    source,
    applied,
    getRevision: () => revision,
    setRevision: (next: number) => {
      revision = next;
    },
    getPreviewCalls: () => previewCalls,
  };
}

/**
 * 搭一张表：列头菜单 + 表级撤销历史，与网格里的接法相同（撤销步交给历史记录）。
 * 用菜单项 id 取它的命令，拿到的与菜单组件是同一份。
 * relationTables 是本项目的表：“关联到”与改成关联时的选表器都从这里读，不给就不接这一通道。
 */
export function setupColumnMenuWithHistory(
  column: BaseGridColumn,
  otherColumns: readonly BaseGridColumn[] = [],
  countTableRows: (query: BaseRowQuery) => Promise<number> = async () => 0,
  relationTables?: readonly BaseGridRelationTargetTable[]
) {
  const harness = createColumnOpsHarness();
  let target: BaseViewLayoutTarget = { viewId: 'v1', expectedLayoutRevision: 3 };
  // 撤销历史从数据源的 layoutTarget 读当前布局版本，写成功后一并换成新版本。
  const source = ref<BaseRowWindowSource>(harness.source);
  const updateLayoutRevision = (revision: number) => {
    target = { ...target, expectedLayoutRevision: revision };
    source.value = { ...source.value, layoutTarget: target };
  };
  const scope = effectScope();
  const built = scope.run(() => {
    const history = useTableUndoHistory({
      containerId: ref('base_menu'),
      source,
      updateLayoutRevision,
    });
    const menu = useGridColumnMenu({
      source,
      containerId: ref('base_menu'),
      resolvedColumns: computed(() => [...otherColumns, column]),
      hiddenColumns: computed(() => []),
      getLayoutTarget: () => target,
      updateLayoutRevision,
      hideColumn: async () => true,
      restoreHiddenColumn: async () => true,
      refreshWindow: () => undefined,
      countTableRows,
      ...(relationTables && { listRelationTables: async () => relationTables }),
      onRecordColumnUndo: step => history.recordStep(step),
    });
    return { menu, history };
  });
  if (!built) throw new Error('菜单作用域没有建起来');
  const { menu, history } = built;
  const anchor = document.createElement('button');

  function commandOf(id: string): GridColumnSettingCommand {
    if (!menu.openColumnMenu(column.id, anchor)) throw new Error(`打不开 ${column.label} 的菜单`);
    const command = buildColumnMenuOptions({
      column,
      columnActions: menu.openMenuActions.value,
      queryActions: menu.openMenuQueryActions.value,
      canCreateAiColumn: false,
      hasGenerationPort: false,
      generationHeaderState: null,
      pendingFileLinks: { count: 0, confirmLabel: '' },
      translate: defaultGridMessageTranslate,
    }).commands.get(`special:${id}`);
    if (command?.kind !== 'format' && command?.kind !== 'display' && command?.kind !== 'editColumn') {
      throw new Error(`菜单里没有设置项 ${id}`);
    }
    return command;
  }

  return {
    harness,
    menu,
    history,
    commandOf,
    dispose: () => {
      scope.stop();
      clearTableUndoHistory('base_menu');
    },
  };
}
