import { posix } from 'node:path';
import { DOMParser, XMLSerializer, type Document, type Element } from '@xmldom/xmldom';
import JSZip from 'jszip';
import { directChildren, getElementByTag, getElements } from '../parser/xml/XmlNode';
import { resolvePptxPartTarget } from '../pptx/pptxPartPath';
import type { ChartPptxPatch } from './chartPptx';

async function readPart(zip: JSZip, path: string): Promise<Document> {
  const file = zip.file(path);
  if (!file) throw new Error(`Chart materialization: missing ${path}`);
  return new DOMParser().parseFromString(await file.async('text'), 'application/xml');
}

/**
 * 只处理本插件生成的单类目列、单工作表。SDK 负责工作簿骨架，数据按原生系列所引用的列序写入。
 * 4.0.1 会把 0 当作空单元格、替换系列名中的 X-Axis，还会在表区域末尾附加单引号。
 */
export async function materializeChartWorkbook(
  zip: JSZip, chartPath: string, chart: Document, { categories, series }: ChartPptxPatch,
): Promise<void> {
  const id = getElementByTag(chart, 'c:externalData')?.getAttribute('r:id');
  const rels = await readPart(zip, posix.join(posix.dirname(chartPath), '_rels', `${posix.basename(chartPath)}.rels`));
  const target = getElements(rels, 'Relationship').find(rel => rel.getAttribute('Id') === id)?.getAttribute('Target');
  if (!target) throw new Error(`Chart materialization: missing workbook for ${chartPath}`);
  const path = resolvePptxPartTarget(chartPath, target);
  const file = zip.file(path);
  if (!file) throw new Error(`Chart materialization: missing ${path}`);
  const book = await JSZip.loadAsync(await file.async('uint8array'));
  const sheetPath = 'xl/worksheets/sheet1.xml';
  const tablePath = 'xl/tables/table1.xml';
  const stringsPath = 'xl/sharedStrings.xml';
  const sheet = await readPart(book, sheetPath);
  const table = await readPart(book, tablePath);
  const strings = await readPart(book, stringsPath);
  const shared = getElements(strings, 'si');
  const rows = getElements(sheet, 'row');
  if (rows.length !== categories.length + 1) throw new Error(`Chart materialization: row count mismatch in ${path}`);
  function writeText(cell: Element, text: string): void {
    const index = getElementByTag(cell, 'v')?.textContent;
    const label = index && shared[Number(index)];
    const value = label && getElementByTag(label, 't');
    if (!value) throw new Error(`Chart materialization: missing shared text in ${path}`);
    value.textContent = text;
  }
  for (const [row, element] of rows.entries()) {
    const cells = directChildren(element, 'c');
    if (cells.length !== series.length + 1) throw new Error(`Chart materialization: column count mismatch in ${path}`);
    if (row === 0) {
      series.forEach(({ source }, column) => writeText(cells[column + 1], source.name));
      continue;
    }
    writeText(cells[0], categories[row - 1]);
    series.forEach(({ source }, column) => {
      const value = getElementByTag(cells[column + 1], 'v');
      if (!value) throw new Error(`Chart materialization: missing numeric cell in ${path}`);
      value.textContent = String(source.values[row - 1]);
    });
  }
  const range = getElementByTag(sheet, 'dimension')?.getAttribute('ref');
  if (!range || !table.documentElement) throw new Error(`Chart materialization: missing table range in ${path}`);
  table.documentElement.setAttribute('ref', range);
  const writer = new XMLSerializer();
  book.file(sheetPath, writer.serializeToString(sheet));
  book.file(tablePath, writer.serializeToString(table));
  book.file(stringsPath, writer.serializeToString(strings));
  zip.file(path, await book.generateAsync({ type: 'uint8array', compression: 'DEFLATE' }));
}
