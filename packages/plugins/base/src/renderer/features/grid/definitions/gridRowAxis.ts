/**
 * 键盘上下移动时可以停留的行。
 *
 * 网格的行号是“扁平行号”：分组视图里组头也占一行，折叠组的数据行不占行。
 * 方向键、PageUp/PageDown、Cmd+上下和 Shift 扩选都按“第几条可停留的数据行”（序号）步进，
 * 再换回扁平行号；直接对扁平行号 ±1 会在跨组时落到组头上。
 */
export interface GridRowAxis {
  /** 可停留的数据行总数；为 0 时网格没有可选中的格子。 */
  readonly count: number;
  /** 扁平行号 → 序号。组头或折叠组的位置归到它前一组的末行（之前没有就归到第一行）。 */
  ordinalOf(flatIndex: number): number;
  /** 序号 → 扁平行号，序号超出范围时夹到两端。 */
  flatIndexOf(ordinal: number): number;
}
