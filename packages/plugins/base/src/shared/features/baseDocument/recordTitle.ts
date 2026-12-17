export interface RecordTitleColumnCandidate {
  readonly type: string;
}

/**
 * 记录标题取整张表按布局顺序的第一个文字列；表里没有文字列时退回当前视图第一列。
 * 不传当前视图列时以传入列的第一列兜底，供只有整表布局的调用方使用。
 */
export function recordTitleColumn<T extends RecordTitleColumnCandidate>(
  tableColumns: readonly T[],
  viewColumns: readonly T[] = tableColumns
): T | null {
  return tableColumns.find(column => column.type === 'text') ?? viewColumns[0] ?? null;
}
