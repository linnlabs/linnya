import type { ChartSeries, ChartType, RenderChartType } from '@plugin/slides/shared';
import { resolveChartOptions, type ChartElement } from './chartOptions';

export interface GeneratedChartSeries {
  source: ChartSeries;
  order: number;
  type: ChartType;
  axis: 'primary' | 'secondary';
  color: string;
}

/** 所有现有图表共享一列有序类目。scatter 也只在类目上放点，没有任何系列充当 X。 */
export function resolveGeneratedChartData(chart: ChartElement, palette: readonly string[]) {
  const options = resolveChartOptions(chart);
  const chartType: RenderChartType = chart.chartType === 'bar' && options.barDir !== 'bar' ? 'column' : chart.chartType;
  const isPieOrDoughnut = chartType === 'pie' || chartType === 'doughnut';
  const series = chart.data.series.map((source, order): GeneratedChartSeries => {
    const type = source.chartType ?? chart.chartType;
    return { source, order, type, axis: source.axis ?? 'primary', color: source.color ?? palette[order % palette.length] };
  });
  return { options, chartType, isPieOrDoughnut, categories: chart.data.categories, series };
}
