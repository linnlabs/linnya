import type { BaseColumnCreateSpec, BaseColumnOperations } from '@plugin/base/shared';
import { resolveGridText, type GridTranslateFn } from '../definitions/gridMessages';
import { relationTargetRequest } from '../functions/relationTarget';
import {
  formatTaskColumnFailure,
  orderedBatchSpecs,
  taskColumnCreateSpec,
  taskColumnLabel,
} from '../functions/taskColumns';
import type { BaseGridNewColumnSubmitPayload } from '../ui/BaseGridNewColumnForm.vue';

export type SubmitNewColumnsResult =
  | {
      readonly ok: true;
      readonly revision: number;
      /** 按界面上的顺序：第一列是表单里填的那一列，其后是一起添加的任务列。 */
      readonly columns: readonly { readonly columnId: string; readonly name: string }[];
    }
  | { readonly ok: false; readonly code: string; readonly message: string };

/** 表单填的那一列：普通列照原样，任务列按种类展开显示类型与用途。 */
function primarySpec(
  translate: GridTranslateFn,
  payload: BaseGridNewColumnSubmitPayload,
  viewId: string | null
): BaseColumnCreateSpec {
  if (payload.taskType) {
    return taskColumnCreateSpec(translate, payload.taskType, {
      name: payload.name,
      viewId,
      ...(payload.placement ? { placement: payload.placement } : {}),
      ...(payload.options ? { options: payload.options } : {}),
      allowSimilar: payload.allowSimilar,
    });
  }
  return {
    name: payload.name,
    type: payload.type,
    viewId,
    ...(payload.options ? { options: payload.options } : {}),
    ...(payload.settings ? { settings: payload.settings } : {}),
    ...relationTargetRequest(payload.targetTableId ?? ''),
    ...(payload.placement ? { placement: payload.placement } : {}),
    ...(payload.allowSimilar ? { allowSimilar: true } : {}),
  };
}

/**
 * 新建列弹层的提交。普通列和单个任务列走单列新建；第一次添加任务状态并勾了“同时添加”时走批量建列，
 * 一个事务建完，只升一次布局版本。表格页和网格自带的弹层两条入口共用这里，调用方按返回的列记撤销。
 */
export async function submitNewColumns(
  ops: BaseColumnOperations,
  translate: GridTranslateFn,
  target: {
    readonly containerId: string;
    readonly viewId: string | null;
    readonly expectedLayoutRevision: number;
  },
  payload: BaseGridNewColumnSubmitPayload
): Promise<SubmitNewColumnsResult> {
  const fail = (receipt: { readonly code: string; readonly message: string; readonly claimedCount?: number }) => ({
    ok: false as const,
    code: receipt.code,
    message: formatTaskColumnFailure(translate, receipt) ?? resolveGridText(translate, receipt.message),
  });
  const first = primarySpec(translate, payload, target.viewId);
  if (!payload.companions?.length) {
    const receipt = await ops.apply({
      kind: 'create',
      containerId: target.containerId,
      expectedLayoutRevision: target.expectedLayoutRevision,
      ...first,
    });
    if (!receipt.ok) return fail(receipt);
    return {
      ok: true,
      revision: receipt.result.revision,
      columns: [{ columnId: receipt.result.columnId, name: payload.name }],
    };
  }
  const companions = payload.companions.map(kind =>
    taskColumnCreateSpec(translate, kind, {
      name: taskColumnLabel(translate, kind),
      viewId: target.viewId,
      ...(payload.placement ? { placement: payload.placement } : {}),
    })
  );
  const { specs, reversed } = orderedBatchSpecs([first, ...companions]);
  const receipt = await ops.createMany({
    containerId: target.containerId,
    expectedLayoutRevision: target.expectedLayoutRevision,
    columns: specs,
  });
  if (!receipt.ok) return fail(receipt);
  const columns = reversed ? [...receipt.result.columns].reverse() : receipt.result.columns;
  return { ok: true, revision: receipt.result.revision, columns };
}
