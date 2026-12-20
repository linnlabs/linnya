export interface SimpleDatePickerClassNames {
  /** 业务 owner 只能通过自己的 class 扩展触发器，不得依赖日期组件内部 selector。 */
  readonly trigger?: string;
}

export interface SimpleDatePickerProps {
  readonly modelValue: Date | null;
  readonly placeholder?: string;
  /** 晚于这一天的日期不可选。 */
  readonly maxDate?: Date | null;
  /** 面板哪一侧与触发器对齐，默认右侧。 */
  readonly align?: 'start' | 'end';
  readonly classNames?: SimpleDatePickerClassNames;
}
