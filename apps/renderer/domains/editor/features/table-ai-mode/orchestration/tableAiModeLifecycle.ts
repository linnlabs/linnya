import { nextFrame } from '@linnya/renderer-ui';
import type { Editor } from '@tiptap/core';
import { generateMessageId } from '@shared/utils/idUtils';
import { isLatestTableAiUndoStep } from '../../../blocks/TableBlock/ai/tableAiUndoStep';
import { deleteColumnByIndex } from '../../../blocks/TableBlock/commands/tableDeleteCommands.js';
import { refreshTableInfoSnapshot } from '../../../blocks/TableBlock/position/tableIdentity';
import { isTableColumnEmpty } from '../../../blocks/TableBlock/structure/tableStructureCommands';
import type { StartTableAiModeSessionInput, TableAiModeSession } from '../definitions/tableAiMode';
import { runAndWaitForTableDocumentChange } from '../functions/waitForTableDocumentChange';
import { useTableAiModeStore } from '../store/tableAiModeStore';
import { tableAiHighlightRuntime } from './tableAiHighlightRuntime';

export interface ActivateTableAiModeInput extends Omit<StartTableAiModeSessionInput, 'sessionId'> {
  readonly sessionId?: string;
}

export function activateTableAiMode(input: ActivateTableAiModeInput): string {
  const sessionId = input.sessionId ?? `table-ai-mode-${generateMessageId()}`;
  useTableAiModeStore().startSession({ ...input, sessionId });
  return sessionId;
}

/**
 * 撤回自动新增、到退出时仍然空着的输出列。
 *
 * 以列里实际有没有内容为准，不看运行结果：中途停止或失败时已写好的格子要留下，用户自己填进去的也要留下。
 */
async function withdrawEmptyInsertedColumn(
  editor: Editor,
  { table, context }: TableAiModeSession,
): Promise<void> {
  const { insertedColumn } = context;
  if (!insertedColumn) return;
  const current = refreshTableInfoSnapshot(editor.state.doc, {
    pos: table.lastKnownPos,
    rootBlockId: table.rootBlockId,
  });
  if (!current || !isTableColumnEmpty(current.node, insertedColumn.index)) return;

  // 加列仍是最近一步时直接撤销它，历史里不留痕迹；之后用户改过别处就只能单独删列，
  // 这次删除不记入历史，否则用户下一次撤销会把空列带回来。
  const withdrawn = await runAndWaitForTableDocumentChange(
    editor,
    () => (isLatestTableAiUndoStep(insertedColumn.undoStep, editor.state)
      ? editor.commands.undo()
      : deleteColumnByIndex(editor, current.pos, insertedColumn.index, { addToHistory: false })),
    200,
  );
  if (withdrawn) await nextFrame();
}

export async function deactivateTableAiMode(editor: Editor | null): Promise<boolean> {
  const store = useTableAiModeStore();
  const activeSession = store.session;
  if (!activeSession || !store.beginClosing(activeSession.sessionId)) return false;

  tableAiHighlightRuntime.clearTableHighlights(activeSession.table);
  if (editor) await withdrawEmptyInsertedColumn(editor, activeSession);
  return store.completeClosing(activeSession.sessionId);
}
