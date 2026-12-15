/**
 * @file markdownChartDiagnostic.ts
 * @description 图表规格准入失败的稳定诊断。`code` 供程序分类，`message` 面向写入图表的 Agent 或工具日志，
 * `detail` 为结构化元数据，供界面层按当前语言渲染本地化错误提示。
 */

export const MARKDOWN_CHART_DIAGNOSTIC_CODES = [
  'invalid_json',
  'not_an_object',
  'invalid_shape',
  'invalid_chart_type',
  'unsupported_version',
  'unknown_field',
  'limit_exceeded',
  'length_mismatch',
  'duplicate_name',
  'out_of_range',
  'invalid_combination',
] as const;

export type MarkdownChartDiagnosticCode = (typeof MARKDOWN_CHART_DIAGNOSTIC_CODES)[number];

export interface MarkdownChartDiagnosticLocation {
  /** 1-based，指围栏正文内的位置。 */
  readonly line: number;
  readonly column: number;
}

export type MarkdownChartDiagnosticDetail =
  | { readonly kind: 'fence_body_too_large'; readonly maxKiB: number }
  | { readonly kind: 'canonical_too_large'; readonly maxKiB: number }
  | { readonly kind: 'empty_json' }
  | { readonly kind: 'invalid_json_syntax'; readonly syntaxError: string }
  | { readonly kind: 'not_an_object' }
  | { readonly kind: 'invalid_chart_type'; readonly allowed: readonly string[] }
  | { readonly kind: 'unsupported_version'; readonly received: string }
  | {
      readonly kind: 'field_not_applicable';
      readonly field: string;
      readonly chartType: string | null;
      readonly inSeries: boolean;
    }
  | { readonly kind: 'unknown_field'; readonly field: string }
  | { readonly kind: 'required_field' }
  | { readonly kind: 'invalid_category_value' }
  | { readonly kind: 'invalid_single_line_text' }
  | { readonly kind: 'invalid_hex_color' }
  | { readonly kind: 'invalid_number_format' }
  | { readonly kind: 'invalid_type'; readonly expected: string }
  | { readonly kind: 'invalid_enum_value'; readonly values: readonly string[] }
  | {
      readonly kind: 'too_small';
      readonly origin: 'array' | 'string' | 'number';
      readonly minimum: number;
      readonly inclusive: boolean;
    }
  | {
      readonly kind: 'too_big';
      readonly origin: 'array' | 'string' | 'number';
      readonly maximum: number;
      readonly inclusive: boolean;
    }
  | { readonly kind: 'omitted_issues'; readonly count: number }
  | { readonly kind: 'categories_limit_exceeded'; readonly count: number; readonly limit: number }
  | { readonly kind: 'series_limit_exceeded'; readonly count: number; readonly limit: number }
  | {
      readonly kind: 'data_points_limit_exceeded';
      readonly points: number;
      readonly seriesCount: number;
      readonly categoryCount: number;
      readonly limit: number;
    }
  | { readonly kind: 'duplicate_series_name'; readonly name: string; readonly firstIndex: number }
  | { readonly kind: 'duplicate_radar_dimension'; readonly name: string; readonly firstIndex: number }
  | {
      readonly kind: 'series_values_length_mismatch';
      readonly seriesIndex: number;
      readonly valuesCount: number;
      readonly categoriesCount: number;
    }
  | {
      readonly kind: 'series_point_colors_length_mismatch';
      readonly seriesIndex: number;
      readonly pointColorsCount: number;
      readonly categoriesCount: number;
    }
  | { readonly kind: 'point_labels_length_mismatch'; readonly pointLabelsCount: number; readonly categoriesCount: number }
  | { readonly kind: 'axis_max_not_greater_than_min'; readonly axisPath: string; readonly min: number }
  | { readonly kind: 'axis_min_must_include_zero'; readonly axisPath: string; readonly min: number }
  | { readonly kind: 'axis_max_must_include_zero'; readonly axisPath: string; readonly max: number }
  | { readonly kind: 'bar_color_by_category_requires_single_unstacked' }
  | { readonly kind: 'bar_color_by_category_forbids_series_color' }
  | { readonly kind: 'percent_stacking_forbids_axis_bounds' }
  | {
      readonly kind: 'percent_stacking_negative_value';
      readonly seriesIndex: number;
      readonly valueIndex: number;
      readonly value: number;
    }
  | { readonly kind: 'percent_stacking_non_positive_total'; readonly categoryIndex: number; readonly total: number }
  | { readonly kind: 'share_requires_single_series'; readonly chartType: 'pie' | 'doughnut'; readonly count: number }
  | {
      readonly kind: 'share_negative_value';
      readonly chartType: 'pie' | 'doughnut';
      readonly valueIndex: number;
      readonly value: number;
    }
  | { readonly kind: 'share_non_positive_total'; readonly chartType: 'pie' | 'doughnut'; readonly total: number }
  | {
      readonly kind: 'radar_value_out_of_range';
      readonly seriesIndex: number;
      readonly valueIndex: number;
      readonly value: number;
      readonly max: number;
    }
  | { readonly kind: 'combo_requires_primary_series' }
  | { readonly kind: 'combo_requires_secondary_axis' }
  | { readonly kind: 'combo_unused_secondary_axis' }
  | { readonly kind: 'combo_point_colors_bar_only'; readonly seriesIndex: number; readonly seriesType: string }
  | { readonly kind: 'combo_line_style_line_only'; readonly seriesIndex: number; readonly seriesType: string };

export interface MarkdownChartDiagnostic {
  readonly code: MarkdownChartDiagnosticCode;
  /** 字段路径，例如 `series[1].values`；根对象为 `$`。 */
  readonly path: string;
  readonly message: string;
  /** 仅 JSON 语法错误携带。 */
  readonly location?: MarkdownChartDiagnosticLocation;
  /** 结构化错误元数据，供界面按当前语言格式化诊断文案。 */
  readonly detail?: MarkdownChartDiagnosticDetail;
}

/** 规则检查阶段使用的路径片段，输出时统一格式化为 {@link MarkdownChartDiagnostic.path}。 */
export type MarkdownChartPathSegment = string | number;
