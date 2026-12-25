/** 清除的是哪一组颜色。 */
export type ColorPickerTarget = 'background' | 'text';

export type ColorPickerCompareMode = 'by-value' | 'by-resolved-hex';

export interface ColorPickerOption<LabelKey extends string = string> {
  readonly value: string;
  readonly labelKey: LabelKey;
  readonly label: string;
  readonly cssVar: string;
  readonly fallbackHex: string;
  /** 色块描边取哪个变量；很浅的背景色靠同色相的深色描边才分得清。 */
  readonly edgeCssVar?: string;
}

export interface ColorPickerOptionDefinition<LabelKey extends string = string> {
  readonly value: string;
  readonly labelKey: LabelKey;
  readonly fallbackLabel: string;
  readonly cssVar: string;
  readonly fallbackHex: string;
  readonly edgeCssVar?: string;
}

export type ColorPickerLabelResolver<LabelKey extends string = string> = (
  key: LabelKey,
) => string;

export type ColorPickerCssVariableReader = (cssVariable: string) => string;

export interface ColorPickerPanelProps<LabelKey extends string = string> {
  readonly backgroundColors?: readonly ColorPickerOption<LabelKey>[];
  readonly textColors?: readonly ColorPickerOption<LabelKey>[];
  /** null 表示没有颜色，标在“无”上；不传表示未知或不一致，不标当前项。 */
  readonly currentBackgroundValue?: string | null;
  readonly currentTextValue?: string | null;
  readonly showBackground?: boolean;
  readonly showText?: boolean;
  /** 每组第一格提供“无颜色”。 */
  readonly showClearButton?: boolean;
  /** “无颜色”那一格的名称；不传时背景为“无颜色”、文字为“默认颜色”。 */
  readonly clearButtonText?: string;
  readonly backgroundTitle?: string;
  readonly textTitle?: string;
  readonly noPadding?: boolean;
  readonly compareMode?: ColorPickerCompareMode;
  readonly labelResolver?: ColorPickerLabelResolver<LabelKey>;
}
