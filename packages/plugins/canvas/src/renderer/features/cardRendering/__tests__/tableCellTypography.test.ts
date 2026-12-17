// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createInertCanvasText } from '../functions/hydrateCanvasManagedImages';

// jsdom 不排版：这里固定三处表面消费的共用规则与 DOM 前提，真实行高由桌面探针量值验证。
function readCss(path: string) {
  return readFileSync(resolve(import.meta.dirname, path), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\s+/g, ' ');
}
function declarations(css: string, selector: string) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const block = new RegExp(`${escaped}\\s*\\{([^}]*)\\}`).exec(css)?.[1];
  if (block === undefined) throw new Error(`missing CSS rule: ${selector}`);
  return new Map(
    [...block.matchAll(/([a-z-]+)\s*:\s*([^;]+);/g)].map(([, name, value]) => [
      name,
      value.replace(/\s+/g, ' ').trim(),
    ])
  );
}

describe('画布表格单元格排版', () => {
  it('编辑态与静态卡面共用卡片正文 token 决定单元格字号和行高，后台测高导入同一份样式', () => {
    const cardCss = readCss('../styles/canvasMediaContent.css');
    const cellRule = declarations(
      cardCss,
      '.canvas-editor-overlay .markdown-document-content :is(td, th), .canvas-card-content.markdown-document-content :is(td, th)'
    );
    expect(cellRule.get('font-size')).toBe('var(--canvas-card-font-size)');
    expect(cellRule.get('line-height')).toBe('var(--canvas-card-line-height)');
    const workerEntry = readFileSync(
      resolve(import.meta.dirname, '../../../hidden-render-worker/workerEntry.ts'),
      'utf8'
    );
    expect(workerEntry).toContain('@linnya/markdown-document-core/style.css');
    expect(workerEntry).toContain('../features/cardRendering/styles/canvasMediaContent.css');
  });

  it('单元格末块不留段距、空段落保留一行高度，规则只作用于表格格子', () => {
    const coreCss = readCss('../../../../../../../markdown-document-core/src/style.css');
    const lastBlock = declarations(
      coreCss,
      '.markdown-document-content table :is(td, th) > :last-child'
    );
    expect(lastBlock.get('margin-bottom')).toBe('0');
    const cellParagraph = declarations(coreCss, '.markdown-document-content table :is(td, th) p');
    expect(cellParagraph.get('min-height')).toBe('1lh');
  });

  it('只读正文仍把单元格内容渲染成格内段落，编辑态与只读态因此命中同一组规则', () => {
    const paragraph = (text?: string) =>
      text
        ? { type: 'paragraph' as const, content: [{ type: 'text' as const, text }] }
        : { type: 'paragraph' as const };
    const fragment = createInertCanvasText(
      {
        type: 'doc',
        content: [
          {
            type: 'table',
            content: [
              {
                type: 'tableRow',
                content: [
                  { type: 'tableHeader', content: [paragraph('表头')] },
                  { type: 'tableHeader', content: [paragraph('说明')] },
                ],
              },
              {
                type: 'tableRow',
                content: [
                  { type: 'tableCell', content: [paragraph('甲'), paragraph('乙')] },
                  { type: 'tableCell', content: [paragraph()] },
                ],
              },
            ],
          },
        ],
      },
      document
    );
    const cells = [...fragment.querySelectorAll('td, th')];
    expect(cells.map(cell => [...cell.children].map(child => child.tagName))).toEqual([
      ['P'],
      ['P'],
      ['P', 'P'],
      ['P'],
    ]);
    expect(cells[3]?.firstElementChild?.textContent).toBe('');
  });
});
