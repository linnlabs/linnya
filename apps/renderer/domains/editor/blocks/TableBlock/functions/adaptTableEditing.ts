import { Plugin, TextSelection } from '@tiptap/pm/state';
import { fixTables, tableEditingKey } from '@tiptap/pm/tables';
import { ReplaceStep } from '@tiptap/pm/transform';
import { isRemoteDocumentTransaction } from '../../../core/transactions/editorTransactionMeta';

/** 连续整段换新时，上游增量检查会反复找同一段旧前缀。完整检查只需遍历一次。 */
export function adaptTableEditing<T>(plugin: Plugin<T>): Plugin<T> {
  const { key, appendTransaction } = plugin.spec;
  if (key !== tableEditingKey || !appendTransaction) return plugin;

  return new Plugin<T>({
    ...plugin.spec,
    appendTransaction(transactions, before, after) {
      // 折叠文字光标无需表格选区转换。表格不规整时仍由上游决定修哪一张表、怎样映射选区。
      if (after.selection instanceof TextSelection && after.selection.empty
        && transactions.some(tr => isRemoteDocumentTransaction(tr) && tr.steps.some(step =>
          step instanceof ReplaceStep && !step.slice.openStart && !step.slice.openEnd && step.slice.content.childCount > 1))
        && !fixTables(after)) return null;
      return appendTransaction.call(this, transactions, before, after);
    },
  });
}
