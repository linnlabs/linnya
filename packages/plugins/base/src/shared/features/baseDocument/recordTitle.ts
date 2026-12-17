export interface RecordTitleColumnCandidate {
  readonly type: string;
}

/**
 * 写入标题、查找和关联引用名称只认整张表按布局顺序的第一个文字列。
 * 没有文字列时调用方报告写不了标题或退回记录身份，不能拿单选等列的内部值当名称。
 */
export function recordTextColumn<T extends RecordTitleColumnCandidate>(
  columns: readonly T[]
): T | undefined {
  return columns.find(column => column.type === 'text');
}

/**
 * 卡片与详情的显示标题，以及新建视图选字段：优先文字列，表里没有文字列时退回当前视图第一列。
 * 调用方在页面装配处算一次并向下传，子视图不再各自重算。
 */
export function recordTitleColumn<T extends RecordTitleColumnCandidate>(
  tableColumns: readonly T[],
  viewColumns: readonly T[]
): T | null {
  return recordTextColumn(tableColumns) ?? viewColumns[0] ?? null;
}
