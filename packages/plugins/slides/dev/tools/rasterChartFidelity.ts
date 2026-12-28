import sharp from 'sharp';
import { invokeHiddenWorker } from '../../../../../src/electron-main/hidden-worker/standaloneHiddenWorkerRuntime';
import { parseSlideRasterResult, type SlideRasterRequest } from '../../src/shared/slideRasterization';
import type { PresentationRenderModel } from '../../src/shared/renderModel';

export const GENERATED_CHART_RASTER_SOURCE = `
const categories = ['2024-01', '2024-02', '2024-03', '2024-04', '2024-05', '2024-06'];
const trend = createSlide();
trend.add(createChart({
  chartType: 'line', position: { x: 0.5, y: 0.5, w: 9, h: 4.5 }, categories,
  series: [{ name: 'Rate', values: [10, 18, 12, 24, 20, 32], color: '#4472C4',
    lineWidth: 2, lineDash: 'dash', marker: 'diamond', showDataLabels: true, dataLabelFormat: '0.0' }],
  categoryAxis: { title: 'Month', labelRotation: 35 },
  valueAxis: { title: 'Rate', min: 0, max: 40, majorUnit: 10 },
  showDataLabels: true, dataLabelContent: 'value', legendPosition: 'bottom'
}));
const composition = createSlide();
composition.add(createChart({
  chartType: 'bar', position: { x: 0.5, y: 0.5, w: 9, h: 4.5 },
  categories: ['A', 'B', 'C', 'D'], stacking: 'percent',
  series: [
    { name: 'Observed', values: [40, 30, 50, 60], color: '#4472C4' },
    { name: 'Remaining', values: [60, 70, 50, 40], color: '#ED7D31' }
  ],
  valueAxis: { majorUnit: 0.25, numberFormat: '0%' },
  showDataLabels: true, dataLabelContent: 'value', dataLabelFormat: '0', legendPosition: 'bottom'
}));
const points = createSlide();
points.add(createChart({
  chartType: 'scatter', position: { x: 0.5, y: 0.5, w: 9, h: 4.5 },
  categories: [1, 10, 30], legendPosition: 'none',
  series: [{ name: 'Sales', values: [2, 5, 8] }, { name: 'Cost', values: [7, 3, 4] }]
}));
compose({ title: 'Generated chart raster admission', layout: '16x9', slides: [trend, composition, points],
  theme: { chart: { palette: ['#4472C4', '#ED7D31'] } } });
`;

/** 真实 generated mapper 输出直接跨 backend/preload codec，不用手写 RenderModel 绕过映射。 */
export async function assertGeneratedChartRenders(model: PresentationRenderModel): Promise<void> {
  if (model.slides.length !== 3) throw new Error('Generated chart smoke requires all source pages');
  for (const slide of model.slides) {
    const raster = parseSlideRasterResult(await invokeHiddenWorker('slides-raster', {
      requestId: `generated-chart-${slide.index}`,
      slide,
      slideSize: model.slideSize,
      profile: { id: 'generated-chart-contract', viewportWidthPx: 960, viewportHeightPx: 540, pixelRatio: 1, format: 'png' },
    }));
    if (raster.status === 'failure') throw new Error(`${raster.error.code}: ${raster.error.message}`);
    const decoded = await sharp(raster.bytes).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    if (decoded.info.width !== 960 || decoded.info.height !== 540) throw new Error('Generated chart PNG size drift');
    const node = slide.elements.find(item => item.kind === 'chart');
    if (node?.kind === 'chart' && node.chartType === 'scatter') {
      // 没有图例。两个系列各应出现三组独立、等距的着色列，连线会把这些列连成一组。
      // 散点有透明度，在白底与网格线上颜色不同。按蓝、橙的通道差区分系列。
      for (const direction of [1, -1]) {
        const columns = new Set<number>();
        for (let i = 0; i < decoded.data.length; i += 4) {
          if ((decoded.data[i + 2] - decoded.data[i]) * direction > 80) {
            columns.add((i / 4) % decoded.info.width);
          }
        }
        const sorted = [...columns].sort((a, b) => a - b);
        const starts = sorted.filter((x, i) => !i || x > sorted[i - 1] + 1);
        if (starts.length !== 3 || Math.abs(starts[0] + starts[2] - 2 * starts[1]) > 2) {
          throw new Error(`Expected three equidistant category points, got columns ${starts.join(',')}`);
        }
      }
      continue;
    }
    let bluePixels = 0;
    for (let offset = 0; offset < decoded.data.length; offset += 4) {
      if (Math.abs(decoded.data[offset] - 68) < 15
        && Math.abs(decoded.data[offset + 1] - 114) < 15
        && Math.abs(decoded.data[offset + 2] - 196) < 15
        && decoded.data[offset + 3] > 240) bluePixels += 1;
    }
    if (bluePixels < 100) throw new Error('Generated chart is blank or lost its series');
  }
  console.log('generated line/percent bar/category points -> RenderModel -> worker codec -> PNG passed');
}

export async function assertTransparentChartRenders(): Promise<void> {
  const chartRequest: SlideRasterRequest = {
    requestId: 'slides-chart-transparent-export-smoke',
    slide: {
      slideId: 'chart-export-slide',
      index: 0,
      layoutKey: 'blank',
      background: { paint: { type: 'none' } },
      elements: [{
        id: 'chart-export',
        kind: 'chart',
        box: { x: 0, y: 0, w: 6, h: 3, unit: 'in' },
        zIndex: 0,
        chartType: 'column',
        categories: ['Q1', 'Q2', 'Q3'],
        series: [{ name: '收入', values: [12, 20, 16] }],
        palette: ['#2563EB'],
      }],
    },
    slideSize: { width: 6, height: 3, unit: 'in' },
    profile: {
      id: 'slides-chart-transparent-export-smoke-v1',
      viewportWidthPx: 576,
      viewportHeightPx: 288,
      pixelRatio: 2,
      format: 'png',
      transparentBackground: true,
    },
  };
  const raster = parseSlideRasterResult(
    await invokeHiddenWorker('slides-raster', chartRequest),
  );
  if (raster.status === 'failure') {
    throw new Error(`chart raster failed: ${raster.error.code}: ${raster.error.message}`);
  }
  const decoded = await sharp(raster.bytes).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  if (decoded.info.width !== 1152 || decoded.info.height !== 576) {
    throw new Error('Chart export raster returned unexpected dimensions');
  }
  const cornerAlpha = decoded.data[3];
  let opaquePixels = 0;
  for (let index = 3; index < decoded.data.length; index += decoded.info.channels) {
    if (decoded.data[index] > 0) opaquePixels += 1;
  }
  if (cornerAlpha !== 0 || opaquePixels < 1000) {
    throw new Error(
      `Chart export raster lost transparency or chart content: corner=${cornerAlpha}, opaque=${opaquePixels}`,
    );
  }
  console.log(`transparent ECharts export passed: ${raster.widthPx}x${raster.heightPx}`);
  await assertChartPlotBackgrounds(chartRequest);
}

/** 非笛卡尔图表不能通过全图背景色伪造 plot-area，否则会覆盖图例通道。 */
async function assertChartPlotBackgrounds(request: SlideRasterRequest): Promise<void> {
  const chart = request.slide.elements[0];
  if (chart?.kind !== 'chart') throw new Error('Chart fidelity requires a chart fixture');
  for (const chartType of ['pie', 'radar'] as const) {
    const raster = parseSlideRasterResult(await invokeHiddenWorker('slides-raster', {
      ...request,
      requestId: `chart-plot-${chartType}`,
      slide: { ...request.slide, elements: [{
        ...chart, chartType,
        plotBackgroundColor: '#123456', seriesLineWidth: 3,
        legend: { visible: true, position: 'right', labelStyle: { color: '#FFFFFF' } },
      }] },
    }));
    if (raster.status === 'failure') throw new Error(raster.error.message);
    const decoded = await sharp(raster.bytes).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    const plot = (10 * decoded.info.width + 10) * 4;
    const legend = (10 * decoded.info.width + decoded.info.width - 10) * 4;
    if (decoded.data[plot] !== 18 || decoded.data[plot + 1] !== 52
      || decoded.data[plot + 2] !== 86 || decoded.data[plot + 3] !== 255
      || decoded.data[legend + 3] !== 0) {
      throw new Error(`${chartType}: plot background must preserve a transparent legend channel`);
    }
  }
  console.log('ECharts plot fidelity passed: pie/radar fill and transparent legend channels');
}
