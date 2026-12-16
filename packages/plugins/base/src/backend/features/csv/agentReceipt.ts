import { clipAgentText } from '../../shared/clipAgentText';

/**
 * 导入回执里 created 全量列出的上限。一万行的 ID 清单约 550KB，会撑满 Agent 的上下文；
 * 超过时只给首尾各 CREATED_EDGE 行和总数，中间的行按文件行号用 read rows 按行序取。
 */
export const CREATED_LIST_LIMIT = 500;
export const CREATED_EDGE = 10;
/** 预检示例里单格只给开头；示例用来核对列对得上不对，不用来读全文。 */
export const SAMPLE_CELL_LIMIT = 200;

export type CreatedRow = { readonly row: number; readonly id: string };

export function summarizeCreated(created: readonly CreatedRow[]) {
  if (created.length <= CREATED_LIST_LIMIT) return { created };
  return {
    created: [...created.slice(0, CREATED_EDGE), ...created.slice(-CREATED_EDGE)],
    createdTotal: created.length,
    createdOmitted: created.length - CREATED_EDGE * 2,
  };
}

export function clipSampleRows(rows: readonly (readonly string[])[]) {
  return rows.map(row => row.map(cell => clipAgentText(cell, SAMPLE_CELL_LIMIT)));
}
