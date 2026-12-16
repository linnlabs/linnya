import { beforeAll, expect, it } from 'vitest';
import { compileFlexInput, buildDeckSpecFromDirectInput, initYoga } from '../codegen';
import { FreeformCompiler } from '../engine/FreeformCompiler';
import { PptxReader } from '../engine/parser/PptxReader';
import { applyTextLayoutToRenderModel } from '../engine/text/renderModelTextLayout';
import { materializeIntrinsicTextBoxes } from '../engine/text/materializeIntrinsicTextBoxes';
import { renderDeck } from './helpers/render-model-mapping-harness';

beforeAll(initYoga);

it('固定宽标签从预览到 PPTX 保留边距、换行与可编辑内容，自动测宽保留右锚点', async () => {
  const text = { _type: 'Text', content: '中文', width: 0.68, height: 1, fontSize: 22 } as const;
  const asymmetric = { top: 0.07, right: 0.12, bottom: 0.03, left: 0.08 };
  const compiled = compileFlexInput({ title: '标签', layout: { width: 10, height: 6, unit: 'in' }, slides: [{ _type: 'Slide', children: [
    text, { ...text, padding: 0 }, { ...text, content: 'A中', padding: asymmetric },
    { _type: 'Text', content: '42', fontSize: 22, top: 1, right: 0.5, padding: { left: 0 } },
  ] }] });
  if (!compiled.input) throw new Error(compiled.error ?? 'expected compiled input');
  const deck = buildDeckSpecFromDirectInput(compiled.input);
  await materializeIntrinsicTextBoxes(deck);
  const model = renderDeck(deck);
  applyTextLayoutToRenderModel(model);
  const nodes = model.slides[0]!.elements.filter(node => node.kind === 'text');
  expect(nodes[0]!.layout?.lines.length).toBeGreaterThan(nodes[1]!.layout!.lines.length);
  expect(nodes[1]!.layout?.lines).toHaveLength(1);
  expect(nodes[3]!.box.x + nodes[3]!.box.w).toBeCloseTo(9.5, 5);
  const imported = await new PptxReader().parse(await new FreeformCompiler().compileDeck(deck));
  const texts = imported.slides[0]!.elements.filter(element => element.type === 'text');
  expect(texts.map(el => el.text)).toEqual(['中文', '中文', 'A中', '42']);
  expect(texts.map(el => el.textBody?.padding)).toEqual([
    { left: 0.1, right: 0.1, top: 0.05, bottom: 0.05 },
    { left: 0, right: 0, top: 0, bottom: 0 }, asymmetric,
    { left: 0, right: 0.1, top: 0.05, bottom: 0.05 },
  ]);
});


it('省略、空对象和显式默认边距在旧稿的流布局中占用相同高度', () => {
  const text = { _type: 'Text', content: '蓝帽', width: 0.68, fontSize: 22 } as const;
  const compiled = compileFlexInput({ title: 'Flow', slides: [{ _type: 'Slide', children: [
    text, { ...text, padding: {} }, { ...text, padding: { top: 0.05, bottom: 0.05, left: 0.1, right: 0.1 } },
  ] }] });
  if (!compiled.input) throw new Error(compiled.error ?? 'expected compiled input');
  const heights = compiled.input.slides[0]!.elements.map(element => element.position.h);
  expect(heights).toHaveLength(3);
  expect(new Set(heights).size).toBe(1);
});
