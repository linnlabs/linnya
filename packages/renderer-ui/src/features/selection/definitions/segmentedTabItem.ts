/** 页签：点了之后下面换成另一页内容。选设置或显示方式用 OptionGroup。 */
export interface SegmentedTabItem {
  readonly id: string;
  readonly label: string;
  readonly count?: number;
  readonly disabled?: boolean;
}
