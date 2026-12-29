import type PptxGenJS from 'pptxgenjs';
import type { ChartSeries, ThemeSpec } from '@plugin/slides/shared';
import { mapPosition, resolveChartPalette, stripHash } from '../visual/presentationVisualDefaults';
import { isStackedBar, resolvePptxLabelPosition, type ChartElement } from './chartOptions';
import { resolveGeneratedChartLayout } from './resolveGeneratedChartLayout';
import { resolveGeneratedChartData, type GeneratedChartSeries } from './resolveGeneratedChartData';
import type { ResolvedChartLayout } from '@plugin/slides/shared/chartLayout';

export interface ChartPptxPatch {
  slideIndex: number;
  marker: string;
  labelPosition?: 'inside' | 'outside' | 'center';
  stacked?: boolean;
  labelContent?: ChartElement['dataLabelContent'];
  horizontalBar: boolean;
  layout?: ResolvedChartLayout;
  categories: string[];
  series: GeneratedChartSeries[];
}
export interface ChartPptxContext { slideIndex: number; plan: ChartPptxPatch[] }

interface ComboGroup {
  type: NonNullable<ChartSeries['chartType']>;
  axis: GeneratedChartSeries['axis'];
  series: GeneratedChartSeries[];
}

/** 只有组合图需要重排。分组键限于组合图显式支持的系列类型和轴。 */
function groupComboSeries(series: GeneratedChartSeries[]): ComboGroup[] {
  const groups: ComboGroup[] = [];
  for (const entry of series) {
    const type = entry.source.chartType;
    if (!type) throw new Error('combo 系列必须声明 chartType。');
    const { axis } = entry;
    let group = groups.find(g => g.type === type && g.axis === axis);
    if (!group) { group = { type, axis, series: [] }; groups.push(group); }
    group.series.push(entry);
  }
  return groups;
}

export function addNativeChart(
  slide: PptxGenJS.Slide,
  chart: ChartElement,
  theme?: ThemeSpec,
  context?: ChartPptxContext,
): void {
  if (!context) throw new Error('原生图表及工作簿需要正式 PPTX materialization context。');
  const palette = resolveChartPalette(theme);
  const resolved = resolveGeneratedChartData(chart, palette);
  const options = { ...mapPosition(chart.position), chartColors: palette.map(c => stripHash(c, 'chart.palette')), ...resolved.options };
  const layout = resolveGeneratedChartLayout(chart, resolved);
  const horizontalBar = resolved.chartType === 'bar';
  if (layout) options.layout = layout.plot;
  const series = resolved.series.map(entry => ({ ...entry, color: stripHash(entry.color, 'series.color') }));
  const groups = chart.chartType === 'combo' ? groupComboSeries(series) : [];
  const entries = chart.chartType === 'combo' ? groups.flatMap(g => g.series) : series;
  options.objectName = `linnya-chart:${context.slideIndex}:${context.plan.length}`;
  context.plan.push({
    slideIndex: context.slideIndex, marker: options.objectName, series: entries, categories: resolved.categories,
    labelPosition: chart.dataLabelPosition, stacked: isStackedBar(options),
    labelContent: chart.dataLabelContent, horizontalBar, layout,
  });
  const data = (entries: ChartPptxPatch['series']): PptxGenJS.OptsChartData[] => entries.map(({ source }) => ({
    name: source.name, labels: resolved.categories, values: source.values,
  }));
  if (chart.chartType !== 'combo') {
    // 饼/环的 palette 按扇区取色；其他图按系列取色。
    if (!resolved.isPieOrDoughnut) options.chartColors = entries.map(s => s.color);
    else if (entries[0]?.source.color) options.chartColors = [entries[0].color];
    // 原生 XY 接口会把第一组业务数据当作横坐标。类目点图用可编辑的无连线折线承载。
    if (chart.chartType === 'scatter') {
      slide.addChart('line', data(entries), { ...options, lineSize: 0, lineDataSymbol: 'circle' });
    } else slide.addChart(chart.chartType, data(entries), options);
    return;
  }
  const multi: PptxGenJS.IChartMulti[] = groups.map(group => ({
    type: group.type,
    data: data(group.series),
    options: {
      chartColors: group.series.map(s => s.color),
      secondaryValAxis: group.axis === 'secondary',
      secondaryCatAxis: group.axis === 'secondary',
      // 组合图没有全局 dataLabelPosition；按系列族转换，避免 outEnd 被折线丢弃。
      ...(chart.dataLabelPosition ? {
        dataLabelPosition: resolvePptxLabelPosition(group.type, chart.dataLabelPosition, false),
      } : {}),
    },
  }));
  if (chart.secondaryValueAxis) options.catAxes = [{}, { catAxisHidden: true, showCatAxisTitle: false }];
  // SDK 在 multi 模式读取第二参数 || 第三参数；空数组会吞掉正式 options。
  slide.addChart(multi, undefined, options);
}
