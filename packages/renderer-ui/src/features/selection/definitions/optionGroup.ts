import type { Component } from 'vue';

export interface OptionGroupItem<Value extends string = string> {
  readonly value: Value;
  /** 显示的文字；只显示图标时用作读屏名称和悬停提示。 */
  readonly label: string;
  readonly icon?: Component;
  readonly disabled?: boolean;
}

export interface OptionGroupProps<Value extends string = string> {
  /** 当前值；没有对应项时哪一格都不标。 */
  readonly modelValue: Value;
  readonly options: readonly OptionGroupItem<Value>[];
  /** 这组选项在选什么，例如“字号”。 */
  readonly label: string;
  /** 只显示图标，尺寸收紧到适合标题行和底栏。 */
  readonly iconOnly?: boolean;
  /** 占满所在的一行，各格等宽；默认按内容定宽。 */
  readonly stretch?: boolean;
  readonly disabled?: boolean;
}
