import { cleanSemanticName } from '@app/schemas/semantic-field-values';
import type { BaseCsvCreateType, BaseCsvMapping } from '../../../shared/definitions/csv';
import type { BaseColumn, BaseLayout } from '../baseDocument/layout';
import { csvOptionLabels } from './recordValues';

/** 预检用名称作临时选项身份；实际写入时同一名称由宿主分配稳定 ID。 */
function proposedColumn(
  name: string,
  type: BaseCsvCreateType,
  rows: string[][],
  index: number
): BaseColumn {
  const column: BaseColumn = { columnId: name, label: name, type };
  if (type === 'select' || type === 'multi_select') {
    const names = new Map<string, string>();
    for (const row of rows) {
      if (!row[index]) continue;
      try {
        for (const label of csvOptionLabels(type, row[index])) {
          const cleaned = cleanSemanticName(label);
          names.set(cleaned.toLowerCase(), cleaned);
        }
      } catch {
        /* 不可解析的单元格在逐行预检时计入该源行。 */
      }
    }
    if (!names.size)
      throw new Error(`CSV 列「${name}」没有可用于建选项的名称，请改映到已有字段或跳过该列。`);
    column.options = Array.from(names.values(), label => ({ id: label, name: label }));
  }
  return column;
}
/**
 * CSV 导入能写的列。生成列的值归生成批次，图片要经宿主接管资产，自动编号由系统分配，
 * 这三种列在导入时都跳过，导出时照常写出。
 */
export function csvImportable(col: BaseColumn): boolean {
  return !col.generation && col.type !== 'image' && col.type !== 'autonumber';
}
export function planCsvColumns(
  layout: BaseLayout,
  names: string[],
  rows: string[][],
  mapping: BaseCsvMapping
) {
  const fields = new Map(Object.entries(mapping.fields ?? {})),
    types = new Map(Object.entries(mapping.createTypes ?? {}));
  const readings = Object.keys(mapping.percentPlain ?? {});
  for (const name of [...fields.keys(), ...types.keys(), ...readings])
    if (!names.includes(name)) throw new Error(`CSV 中没有列 ${name}。`);
  const used = new Set<string>();
  const planned = names.map((name, index) => {
    const fieldId = fields.get(name),
      type = types.get(name);
    const matches = layout.columns.filter(c =>
      fieldId === undefined ? (c.label ?? c.columnId) === name : c.columnId === fieldId
    );
    if (type && (matches.length || fields.has(name)))
      throw new Error(`只能选择 CSV 中未匹配的列名新建：${name}。`);
    if (matches.length > 1) throw new Error(`表中有多个字段叫 ${name}。`);
    const match = matches[0];
    if (!match && fieldId) throw new Error(`为 ${name} 指定的目标字段已不存在。`);
    if (match && used.has(match.columnId))
      throw new Error(`多个 CSV 列指向同一目标字段：${name}。`);
    if (match) used.add(match.columnId);
    const proposed = type ? proposedColumn(name, type, rows, index) : null;
    return {
      name,
      match,
      proposed,
      column: match && !csvImportable(match) ? null : (match ?? proposed),
    };
  });
  // 读法只对写进百分比列的 CSV 列有意义；指到别的列多半是列名写错，不悄悄忽略。
  for (const name of readings)
    if (planned.find(entry => entry.name === name)?.column?.type !== 'percent')
      throw new Error(`只有导入到百分比列的 CSV 列才能指定不带 % 的读法：${name}。`);
  return planned;
}
