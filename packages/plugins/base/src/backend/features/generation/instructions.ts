import type { BaseColumnContext } from '../../../shared/definitions/columnTypes';

/**
 * 给模型的固定说明：整格回复就是单元格的值，格式照列登记表；没有列名时省去列名行。
 * 不写“不要解释”：用户可以让文字列写一段解释，那段解释就是这一格的值。
 */
export function generationInstructions(column: BaseColumnContext, acceptedValue: string): string {
  return [
    'You fill one cell of a table. Your whole reply is saved as the cell value, so reply with the value only: nothing before or after it, no label, quotation marks or code block.',
    ...(column.label ? [`Column: <column_name>${column.label}</column_name>`] : []),
    `Accepted value: ${acceptedValue}`,
  ].join('\n');
}
