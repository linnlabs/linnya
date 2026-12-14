/**
 * @file formatChartDiagnosticMessage.ts
 * @description 将 `@app/schemas` 产出的结构化图表校验诊断按当前语言格式化为界面文案。
 *
 * 准入层的 `diagnostic.message` 仍面向写入工具与日志保持稳定英文；界面展示统一从
 * `diagnostic.detail` 经编辑器文案表渲染，避免中文界面露出英文 JSON 解析或规则错误。
 */

import type { MarkdownChartDiagnostic, MarkdownChartType } from '@app/schemas'
import type { EditorMessageKey, EditorMessageResolver } from '../../../definitions/editorMessages'

const CHART_TYPE_MESSAGE_KEYS: Readonly<Record<MarkdownChartType, EditorMessageKey>> = {
  bar: 'editor.chart.type.bar',
  line: 'editor.chart.type.line',
  area: 'editor.chart.type.area',
  pie: 'editor.chart.type.pie',
  doughnut: 'editor.chart.type.doughnut',
  scatter: 'editor.chart.type.scatter',
  radar: 'editor.chart.type.radar',
  combo: 'editor.chart.type.combo',
}

const VALUE_TYPE_MESSAGE_KEYS: Readonly<Record<string, EditorMessageKey>> = {
  string: 'editor.chart.diagnostic.type.string',
  number: 'editor.chart.diagnostic.type.number',
  int: 'editor.chart.diagnostic.type.integer',
  integer: 'editor.chart.diagnostic.type.integer',
  boolean: 'editor.chart.diagnostic.type.boolean',
  array: 'editor.chart.diagnostic.type.array',
  object: 'editor.chart.diagnostic.type.object',
  record: 'editor.chart.diagnostic.type.object',
  null: 'editor.chart.diagnostic.type.null',
}

function formatChartTypeLabel(
  chartType: string,
  editorMessage: EditorMessageResolver,
): string {
  const key = (CHART_TYPE_MESSAGE_KEYS as Readonly<Record<string, EditorMessageKey | undefined>>)[chartType]
  return key ? editorMessage(key) : chartType
}

function formatExpectedTypeLabel(
  expected: string,
  editorMessage: EditorMessageResolver,
): string {
  const key = VALUE_TYPE_MESSAGE_KEYS[expected]
  return key ? editorMessage(key) : expected
}

export function formatChartDiagnosticMessage(
  diagnostic: MarkdownChartDiagnostic,
  editorMessage: EditorMessageResolver,
): string {
  const detail = diagnostic.detail
  if (!detail) return diagnostic.message

  switch (detail.kind) {
    case 'fence_body_too_large':
      return editorMessage('editor.chart.diagnostic.fenceBodyTooLarge', { maxKiB: detail.maxKiB })
    case 'canonical_too_large':
      return editorMessage('editor.chart.diagnostic.canonicalTooLarge', { maxKiB: detail.maxKiB })
    case 'empty_json':
      return editorMessage('editor.chart.diagnostic.emptyJson')
    case 'invalid_json_syntax':
      // 行列位置来自准入层解析结果，界面据此给出带位置或不带位置的本地化提示。
      if (diagnostic.location) {
        return editorMessage('editor.chart.diagnostic.invalidJsonSyntaxAt', {
          line: diagnostic.location.line,
          column: diagnostic.location.column,
          syntaxError: detail.syntaxError,
        })
      }
      return editorMessage('editor.chart.diagnostic.invalidJsonSyntax', {
        syntaxError: detail.syntaxError,
      })
    case 'not_an_object':
      return editorMessage('editor.chart.diagnostic.notAnObject')
    case 'invalid_chart_type':
      return editorMessage('editor.chart.diagnostic.invalidChartType', {
        allowed: detail.allowed.join(', '),
      })
    case 'unsupported_version':
      return editorMessage('editor.chart.diagnostic.unsupportedVersion', {
        received: detail.received,
      })
    case 'field_not_applicable':
      if (detail.chartType) {
        return editorMessage(
          detail.inSeries
            ? 'editor.chart.diagnostic.seriesFieldNotApplicable'
            : 'editor.chart.diagnostic.fieldNotApplicable',
          {
            field: detail.field,
            chartType: formatChartTypeLabel(detail.chartType, editorMessage),
          },
        )
      }
      return editorMessage(
        detail.inSeries
          ? 'editor.chart.diagnostic.seriesFieldNotApplicableGeneric'
          : 'editor.chart.diagnostic.fieldNotApplicableGeneric',
        { field: detail.field },
      )
    case 'unknown_field':
      return editorMessage('editor.chart.diagnostic.unknownField', { field: detail.field })
    case 'required_field':
      return editorMessage('editor.chart.diagnostic.requiredField')
    case 'invalid_category_value':
      return editorMessage('editor.chart.diagnostic.invalidCategoryValue')
    case 'invalid_single_line_text':
      return editorMessage('editor.chart.diagnostic.invalidSingleLineText')
    case 'invalid_hex_color':
      return editorMessage('editor.chart.diagnostic.invalidHexColor')
    case 'invalid_number_format':
      return editorMessage('editor.chart.diagnostic.invalidNumberFormat')
    case 'invalid_type':
      return editorMessage('editor.chart.diagnostic.invalidType', {
        expected: formatExpectedTypeLabel(detail.expected, editorMessage),
      })
    case 'invalid_enum_value':
      return editorMessage('editor.chart.diagnostic.invalidEnumValue', {
        values: detail.values.join(', '),
      })
    case 'too_small':
      if (detail.origin === 'array') {
        return editorMessage('editor.chart.diagnostic.tooSmallArray', { minimum: detail.minimum })
      }
      if (detail.origin === 'string') {
        return editorMessage('editor.chart.diagnostic.tooSmallString', { minimum: detail.minimum })
      }
      return editorMessage(
        detail.inclusive
          ? 'editor.chart.diagnostic.tooSmallNumberInclusive'
          : 'editor.chart.diagnostic.tooSmallNumberExclusive',
        { minimum: detail.minimum },
      )
    case 'too_big':
      if (detail.origin === 'array') {
        return editorMessage('editor.chart.diagnostic.tooBigArray', { maximum: detail.maximum })
      }
      if (detail.origin === 'string') {
        return editorMessage('editor.chart.diagnostic.tooBigString', { maximum: detail.maximum })
      }
      return editorMessage(
        detail.inclusive
          ? 'editor.chart.diagnostic.tooBigNumberInclusive'
          : 'editor.chart.diagnostic.tooBigNumberExclusive',
        { maximum: detail.maximum },
      )
    case 'omitted_issues':
      return editorMessage('editor.chart.diagnostic.omittedIssues', { count: detail.count })
    case 'categories_limit_exceeded':
      return editorMessage('editor.chart.diagnostic.categoriesLimitExceeded', {
        count: detail.count,
        limit: detail.limit,
      })
    case 'series_limit_exceeded':
      return editorMessage('editor.chart.diagnostic.seriesLimitExceeded', {
        count: detail.count,
        limit: detail.limit,
      })
    case 'data_points_limit_exceeded':
      return editorMessage('editor.chart.diagnostic.dataPointsLimitExceeded', {
        points: detail.points,
        seriesCount: detail.seriesCount,
        categoryCount: detail.categoryCount,
        limit: detail.limit,
      })
    case 'duplicate_series_name':
      return editorMessage('editor.chart.diagnostic.duplicateSeriesName', {
        name: detail.name,
        firstNumber: detail.firstIndex + 1,
      })
    case 'duplicate_radar_dimension':
      return editorMessage('editor.chart.diagnostic.duplicateRadarDimension', {
        name: detail.name,
        firstNumber: detail.firstIndex + 1,
      })
    case 'series_values_length_mismatch':
      return editorMessage('editor.chart.diagnostic.seriesValuesLengthMismatch', {
        seriesNumber: detail.seriesIndex + 1,
        valuesCount: detail.valuesCount,
        categoriesCount: detail.categoriesCount,
      })
    case 'series_point_colors_length_mismatch':
      return editorMessage('editor.chart.diagnostic.seriesPointColorsLengthMismatch', {
        seriesNumber: detail.seriesIndex + 1,
        pointColorsCount: detail.pointColorsCount,
        categoriesCount: detail.categoriesCount,
      })
    case 'point_labels_length_mismatch':
      return editorMessage('editor.chart.diagnostic.pointLabelsLengthMismatch', {
        pointLabelsCount: detail.pointLabelsCount,
        categoriesCount: detail.categoriesCount,
      })
    case 'axis_max_not_greater_than_min':
      return editorMessage('editor.chart.diagnostic.axisMaxNotGreaterThanMin', {
        min: detail.min,
      })
    case 'axis_min_must_include_zero':
      return editorMessage('editor.chart.diagnostic.axisMinMustIncludeZero', {
        min: detail.min,
      })
    case 'axis_max_must_include_zero':
      return editorMessage('editor.chart.diagnostic.axisMaxMustIncludeZero', {
        max: detail.max,
      })
    case 'bar_color_by_category_requires_single_unstacked':
      return editorMessage('editor.chart.diagnostic.barColorByCategoryRequiresSingleUnstacked')
    case 'bar_color_by_category_forbids_series_color':
      return editorMessage('editor.chart.diagnostic.barColorByCategoryForbidsSeriesColor')
    case 'percent_stacking_forbids_axis_bounds':
      return editorMessage('editor.chart.diagnostic.percentStackingForbidsAxisBounds')
    case 'percent_stacking_negative_value':
      return editorMessage('editor.chart.diagnostic.percentStackingNegativeValue', {
        value: detail.value,
      })
    case 'percent_stacking_non_positive_total':
      return editorMessage('editor.chart.diagnostic.percentStackingNonPositiveTotal', {
        categoryNumber: detail.categoryIndex + 1,
        total: detail.total,
      })
    case 'share_requires_single_series':
      return editorMessage('editor.chart.diagnostic.shareRequiresSingleSeries', {
        chartType: formatChartTypeLabel(detail.chartType, editorMessage),
        count: detail.count,
      })
    case 'share_negative_value':
      return editorMessage('editor.chart.diagnostic.shareNegativeValue', {
        chartType: formatChartTypeLabel(detail.chartType, editorMessage),
        value: detail.value,
      })
    case 'share_non_positive_total':
      return editorMessage('editor.chart.diagnostic.shareNonPositiveTotal', {
        chartType: formatChartTypeLabel(detail.chartType, editorMessage),
        total: detail.total,
      })
    case 'radar_value_out_of_range':
      return editorMessage('editor.chart.diagnostic.radarValueOutOfRange', {
        value: detail.value,
        max: detail.max,
      })
    case 'combo_requires_primary_series':
      return editorMessage('editor.chart.diagnostic.comboRequiresPrimarySeries')
    case 'combo_requires_secondary_axis':
      return editorMessage('editor.chart.diagnostic.comboRequiresSecondaryAxis')
    case 'combo_unused_secondary_axis':
      return editorMessage('editor.chart.diagnostic.comboUnusedSecondaryAxis')
    case 'combo_point_colors_bar_only':
      return editorMessage('editor.chart.diagnostic.comboPointColorsBarOnly', {
        seriesType: formatChartTypeLabel(detail.seriesType, editorMessage),
      })
    case 'combo_line_style_line_only':
      return editorMessage('editor.chart.diagnostic.comboLineStyleLineOnly', {
        seriesType: formatChartTypeLabel(detail.seriesType, editorMessage),
      })
    default: {
      const exhaustive: never = detail
      return exhaustive
    }
  }
}
