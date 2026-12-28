import { DOMParser, type Element } from '@xmldom/xmldom';
import JSZip from 'jszip';
import { expect, it } from 'vitest';
import { buildDeckSpecFromDirectInput, compileFlexInput, initYoga } from '@plugin/slides/backend-codegen';
import { mapChartNodeToEChartsOption } from '../../renderer/features/konvaPreview/functions/echartsMapper';
import { RenderModelMapper } from '../engine/parser/RenderModelMapper';
import { getElements, getElementByTag } from '../engine/parser/xml/XmlNode';
import { materializePresentationPptx } from '../features/presentationBuildExecution';
import { preparePresentationMaterialization } from '../features/presentationBuildExecution/orchestration/preparePresentationMaterialization';
import { executeDeckSource } from './helpers/inspect-deck-source';

const parse = (xml: string) => new DOMParser().parseFromString(xml, 'application/xml');
const palette = ['#2468C4', '#D85C28', '#33854B'];
const observations = [
  { name: '销量', values: [2, 5, 8] },
  { name: '成本', values: [7, 3, 4] },
  { name: 'X-Axis 增量', values: [0, -1, 3] },
];

function required(parent: Element, tag: string): Element {
  const node = getElementByTag(parent, tag);
  if (!node) throw new Error(`Missing ${tag} in ${parent.tagName}`);
  return node;
}

async function readWorkbook(zip: JSZip) {
  const workbook = await JSZip.loadAsync(await zip.file(/ppt\/embeddings\/.*\.xlsx$/)[0].async('nodebuffer'));
  const strings = getElements(parse(await workbook.file('xl/sharedStrings.xml')!.async('text')), 'si');
  const sheet = parse(await workbook.file('xl/worksheets/sheet1.xml')!.async('text'));
  const table = parse(await workbook.file('xl/tables/table1.xml')!.async('text'));
  const rows = getElements(sheet, 'row').map(row => getElements(row, 'c').map(cell => {
    const raw = required(cell, 'v').textContent;
    if (cell.getAttribute('t') === 's') return strings[Number(raw)].textContent;
    // Number('') 也是 0，会让 Excel 里的空白格蒙混过关。
    expect(raw).not.toBe('');
    return Number(raw);
  }));
  return { rows, range: table.documentElement?.getAttribute('ref') };
}

// 从源码的行列独立推导期望值，不能拿预览生成的数据作为原生导出的答案。
for (const declaration of ['createChart({ chartType: "scatter" })', 'createChart("scatter")']) {
  it.each([
    { count: 1, labels: [1, 10, 30] },
    { count: 2, labels: ['Q1', 'Q2', 'Q3'] },
    { count: 3, labels: ['01', '华东 & 华南', '30'] },
  ])(`${declaration} 的 $count 个系列在预览、原生点图和内嵌表格中逐点一致`, async ({ count, labels }) => {
    const series = observations.slice(0, count);
    const categories = labels.map(String);
    const source = `
const s = createSlide();
const c = ${declaration};
c.width = 9;
c.height = 4;
c.legendPosition = "bottom";
c.categories = ${JSON.stringify(labels)};
c.series = ${JSON.stringify(series)};
s.add(c);
compose({title: "市场", slides: [s], theme: {chart: {palette: ${JSON.stringify(palette)}}}});
`;
    const raw = await executeDeckSource('category-points', source);
    await initYoga();
    const compiled = compileFlexInput(raw);
    if (!compiled.input) throw new Error(compiled.error);
    const deck = buildDeckSpecFromDirectInput(compiled.input);
    const model = new RenderModelMapper().fromGeneratedDeck('deck', 1, deck.title, deck, { width: 10, height: 5.625 });
    const node = model.slides[0].elements.find(element => element.kind === 'chart');
    if (!node || node.kind !== 'chart') throw new Error('Missing chart');
    expect(mapChartNodeToEChartsOption(node)).toMatchObject({
      xAxis: { type: 'category', data: categories },
      series: series.map(({ name, values }, index) => ({
        type: 'scatter', name, data: values, itemStyle: { color: palette[index] },
      })),
      legend: { data: series.map(s => s.name) },
    });

    const input = await preparePresentationMaterialization(deck, undefined, {});
    const zip = await JSZip.loadAsync(await materializePresentationPptx(input));
    const chart = parse(await zip.file(/ppt\/charts\/chart\d+\.xml$/)[0].async('text'));
    const native = getElements(chart, 'c:ser');
    expect(native).toHaveLength(count);
    expect(getElements(chart, 'c:catAx')).toHaveLength(1);
    expect(getElements(chart, 'c:legend')).toHaveLength(1);
    for (const [index, entry] of native.entries()) {
      const column = String.fromCharCode(66 + index);
      expect(required(entry, 'c:order').getAttribute('val')).toBe(String(index));
      const marker = required(entry, 'c:marker');
      expect(required(marker, 'c:symbol').getAttribute('val')).toBe('circle');
      expect(required(marker, 'a:srgbClr').getAttribute('val')).toBe(palette[index].slice(1));
      expect(getElements(required(entry, 'c:spPr'), 'a:noFill')).toHaveLength(1);
      const header = required(entry, 'c:tx');
      expect(required(header, 'c:v').textContent).toBe(series[index].name);
      expect(required(header, 'c:f').textContent).toBe(`Sheet1!$${column}$1`);
      const cat = required(entry, 'c:cat');
      const val = required(entry, 'c:val');
      expect(required(cat, 'c:f').textContent).toBe('Sheet1!$A$2:$A$4');
      expect(required(val, 'c:f').textContent).toBe(`Sheet1!$${column}$2:$${column}$4`);
      expect(getElements(cat, 'c:v').map(v => v.textContent)).toEqual(categories);
      expect(getElements(val, 'c:v').map(v => v.textContent)).toEqual(series[index].values.map(String));
    }

    const { rows, range } = await readWorkbook(zip);
    expect(range).toBe(`A1:${String.fromCharCode(65 + count)}4`);
    expect(rows).toEqual([
      ['', ...series.map(s => s.name)],
      ...categories.map((label, point) => [label, ...series.map(s => s.values[point])]),
    ]);
  });
}

it.each(['bar', 'line', 'area', 'radar', 'pie', 'doughnut', 'combo'])(
  '%s 保留工作簿零值，系列重排后原生引用仍指向自己的数据列',
  async chartType => {
    const series = chartType === 'combo' ? [
      { name: 'A', chartType: 'line', values: [0, 2, 4] },
      { name: 'B', chartType: 'bar', values: [5, 0, 7] },
      { name: 'C', chartType: 'line', values: [1, 3, 0] },
    ] : [{ name: 'A', values: [0, 2, 4] }];
    const source = `
const s = createSlide();
s.add(createChart({width: 9, height: 4, chartType: "${chartType}", categories: ["甲","乙","丙"],
  series: ${JSON.stringify(series)}}));
compose({title: "变化", slides: [s]});`;
    const raw = await executeDeckSource('category-workbook', source);
    await initYoga();
    const { input, error } = compileFlexInput(raw);
    if (!input) throw new Error(error);
    const prepared = await preparePresentationMaterialization(buildDeckSpecFromDirectInput(input), undefined, {});
    const zip = await JSZip.loadAsync(await materializePresentationPptx(prepared));
    const chart = parse(await zip.file(/ppt\/charts\/chart\d+\.xml$/)[0].async('text'));
    const { rows, range } = await readWorkbook(zip);
    expect(range).toBe(chartType === 'combo' ? 'A1:D4' : 'A1:B4');
    const native = getElements(chart, 'c:ser');
    expect(native).toHaveLength(series.length);
    for (const [index, entry] of native.entries()) {
      const expected = series[Number(required(entry, 'c:order').getAttribute('val'))];
      const column = String.fromCharCode(66 + index);
      const val = required(entry, 'c:val');
      expect(required(val, 'c:f').textContent).toBe(`Sheet1!$${column}$2:$${column}$4`);
      expect(getElements(val, 'c:v').map(v => v.textContent)).toEqual(expected.values.map(String));
      expect(rows.map(row => row[index + 1])).toEqual([expected.name, ...expected.values]);
    }
  },
);
