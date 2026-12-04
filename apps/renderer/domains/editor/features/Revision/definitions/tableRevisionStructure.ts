/**
 * 表格修订的结构账本：一张表在修订显示期间，哪几行、哪几列是新增或删除。
 *
 * 为什么放在账本而不是节点上：行、格没有稳定身份，Markdown 也表达不了“这一行是提议新增的”；
 * 给节点加属性会让每次保存的 JSON 都多出字段（后端严格校验未知属性），给节点挂标记会在表格里多包一层元素。
 * 账本只存在于投影期间，不可能写进正文。代价是行号、列号必须稳定，所以修订期间表格结构被锁住
 * （见 extensions/revision/TableRevisionStructureExtension）。
 *
 * 所有下标都是“投影后那张表”的行列下标（同时包含被删除和新增的行列）。
 */
export interface TableRevisionStructure {
  /** 投影后表格的行数、列数；当前表格形状与之不符时账本失效，必须报冲突而不是猜。 */
  rowCount: number
  columnCount: number
  insertedRows: readonly number[]
  deletedRows: readonly number[]
  insertedColumns: readonly number[]
  deletedColumns: readonly number[]
  /**
   * 对齐方式改了的格：投影显示提议的对齐，这里记原来的对齐，还原基线时写回。
   * Markdown 只表达对齐；列宽、样式等属性一律沿用原格，不会出现在这里。
   */
  alignmentChanges: readonly TableCellAlignmentChange[]
}

export interface TableCellAlignmentChange {
  row: number
  column: number
  baselineAlign: string | null
}

export type TableRevisionLineKind = 'same' | 'modified' | 'deleted' | 'inserted'

/** 对齐后的一行或一列：在原表、提议表中的下标（新增没有原表下标，删除没有提议下标）。 */
export interface TableRevisionLine {
  kind: TableRevisionLineKind
  baseline?: number
  proposed?: number
}

export interface TableRevisionAlignment {
  rows: readonly TableRevisionLine[]
  columns: readonly TableRevisionLine[]
}
