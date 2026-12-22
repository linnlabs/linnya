import assert from 'node:assert/strict';
import { computed, effectScope, ref } from 'vue';
import { withActionActor } from 'src/domains/action-ledger';
import { readLayout } from '../../base/src/backend/features/baseDocument/content';
import { executeColumnMessage } from '../../base/src/backend/features/columnManagement/executeMessage';
import { gridColumns } from '../../base/src/renderer/features/baseDocument/gridColumns';
import type { BaseGridColumn } from '../../base/src/renderer/features/grid/definitions/gridTypes';
import { useGridColumnMenu } from '../../base/src/renderer/features/grid/orchestration/useGridColumnMenu';
import {
  clearTableUndoHistory,
  useTableUndoHistory,
} from '../../base/src/renderer/features/grid/orchestration/useTableUndoHistory';
import { createColumnOpsHarness } from '../../base/src/renderer/features/grid/testing/columnMenuHarness';
import type { BaseColumnOperations, BaseRowWindowSource } from '../../base/src/shared';
import { changeResult } from '../../base/src/shared/features/columnManagement/changeResult';
import {
  columnMessage,
  createManyResult,
  previewResult,
  tagsResult,
} from '../../base/src/shared/features/columnManagement/messages';
import { attachProjectCli } from './baseCli';
import { baseWorkspace } from './baseProject';

export const runActor = {
  kind: 'run',
  runId: 'base-run',
  rootRunId: 'base-run',
  parentRunId: null,
  toolCallId: null,
  conversationId: 'base-test',
} as const;

/** 只替换跨进程传输：网格的列操作直接进后端的同一个消息入口，回执照常按合同解析。 */
function columnOperations(db: Parameters<typeof executeColumnMessage>[0], projectId: string): BaseColumnOperations {
  const run = (message: unknown) =>
    withActionActor({ kind: 'user' }, () => executeColumnMessage(db, projectId, columnMessage.parse(message)));
  return {
    createMany: async request => createManyResult.parse(run({ op: 'columnCreateMany', request })),
    listTags: async containerId => tagsResult.parse(run({ op: 'columnTags', request: { containerId } })).result,
    previewType: async request => previewResult.parse(run({ op: 'columnPreview', request })),
    apply: async request => changeResult.parse(run({ op: 'columnChange', request })),
  };
}

export async function gridWorkspace() {
  const p = await attachProjectCli(await baseWorkspace());
  const { tableId: table, db, projectId, command, locator } = p;
  const layout = () => readLayout(db, table);
  const add = (input: unknown) =>
    command(['structure', 'column-add', table, String(layout().revision), '--file', locator], input);
  const task = (args: string[]) => command(['task', args[0], table, ...args.slice(1)], undefined, 0, false, runActor);
  const ops = columnOperations(db, projectId);
  const columns = (): readonly BaseGridColumn[] => gridColumns(layout(), layout().columns).columns;
  return { ...p, table, layout, add, task, ops, columns };
}

/** 网格里的列头菜单加表级撤销历史，接真实后端；每次写入后按新布局重新投影列。 */
export function gridMenu(p: Awaited<ReturnType<typeof gridWorkspace>>) {
  const columns = ref(p.columns());
  const target = () => ({ viewId: null, expectedLayoutRevision: p.layout().revision });
  const source = ref<BaseRowWindowSource>({
    ...createColumnOpsHarness(p.ops).source,
    layoutTarget: target(),
  });
  const refresh = () => {
    columns.value = p.columns();
    source.value = { ...source.value, layoutTarget: target() };
  };
  const scope = effectScope();
  const built = scope.run(() => {
    const history = useTableUndoHistory({
      containerId: ref(p.table),
      source,
      updateLayoutRevision: refresh,
    });
    const menu = useGridColumnMenu({
      source,
      containerId: ref(p.table),
      resolvedColumns: computed(() => columns.value),
      hiddenColumns: computed(() => []),
      getLayoutTarget: target,
      updateLayoutRevision: refresh,
      hideColumn: async () => true,
      restoreHiddenColumn: async () => true,
      refreshWindow: refresh,
      countTableRows: async () => 0,
      onRecordColumnUndo: step => history.recordStep(step),
    });
    return { menu, history };
  });
  assert(built);
  const column = (label: string) => {
    const found = columns.value.find(c => c.label === label);
    assert(found, `找不到列 ${label}`);
    return found;
  };
  return {
    ...built,
    source,
    column,
    /** 别处的写入（新建列弹层）后，页面经变更推送重读布局；这里直接重读。 */
    refresh,
    dispose: () => {
      scope.stop();
      clearTableUndoHistory(p.table);
    },
  };
}
