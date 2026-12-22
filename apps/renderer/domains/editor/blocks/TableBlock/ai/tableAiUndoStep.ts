import { closeHistory, undoDepth } from '@tiptap/pm/history';
import type { EditorState, Transaction } from '@tiptap/pm/state';

/**
 * 一次表格 AI 填写在编辑器撤销历史里的那一步。
 *
 * 填写由多次独立事务组成（新增输出列、逐格写入），中间隔着用户写指令和模型作答的时间。
 * 历史插件默认把间隔超过半秒或位置不相邻的事务各记一步，用户要按很多次撤销才能回到填写之前。
 */
export interface TableAiUndoStep {
  readonly id: string;
  /** 这一步写入后的撤销深度；深度变了说明之后有别人的改动或撤销，不能再往里并。 */
  readonly depth: number | null;
}

export function createTableAiUndoStep(id: string): TableAiUndoStep {
  return { id, depth: null };
}

export function isLatestTableAiUndoStep(step: TableAiUndoStep, state: EditorState): boolean {
  return step.depth === undoDepth(state);
}

/**
 * 把事务记进这一步。
 *
 * 历史插件把 `composition` 标识相同的连续事务并成一步，不看间隔和位置，这里借用它的合并规则。
 * 用户在填写途中改过别处时另起一步：并进去会让一次撤销同时抹掉用户自己的改动。
 */
export function recordInTableAiUndoStep(
  step: TableAiUndoStep,
  state: EditorState,
  transaction: Transaction,
): void {
  if (!isLatestTableAiUndoStep(step, state)) closeHistory(transaction);
  transaction.setMeta('composition', step.id);
}

/** 事务提交之后调用，记住这一步现在的位置。 */
export function settleTableAiUndoStep(step: TableAiUndoStep, state: EditorState): TableAiUndoStep {
  return { id: step.id, depth: undoDepth(state) };
}
