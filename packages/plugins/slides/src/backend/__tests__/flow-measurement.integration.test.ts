import JSZip from 'jszip';
import { expect, it } from 'vitest';
import { loadYoga } from 'yoga-layout/load';
import { SandboxProfileRegistry } from 'src/features/sandbox/SandboxProfileRegistry';
import { SandboxService } from 'src/features/sandbox/SandboxService';
import { createSandboxEvaluatorTestRunner } from 'src/features/sandbox/testing/createSandboxEvaluatorTestRunner';
import { resolveSlideSizeInches } from '@plugin/slides/shared';
import { isSlideRenderModel } from '@plugin/slides/shared/renderModel';
import { projectEditingPreviewSlide } from '../../renderer/features/editingPreview';
import { CodegenDeckBuilder } from '../codegen/CodegenDeckBuilder';
import { pptComposeProfile } from '../sandbox/pptComposeProfile';
import { RenderModelMapper } from '../engine/parser/RenderModelMapper';
import { applyTextLayoutToRenderModel } from '../engine/text/renderModelTextLayout';
import { createInProcessPresentationBuildExecution, materializePresentationPptx } from '../features/presentationBuildExecution';
import { createPresentationBuildWorkerCompileComposeRequest, parsePresentationBuildWorkerRequest } from '../features/presentationBuildExecution/functions/presentationBuildWorkerCodec';
import { preparePresentationMaterialization } from '../features/presentationBuildExecution/orchestration/preparePresentationMaterialization';

async function build(content: string, table = false, paintOrder?: readonly string[]) {
  const profiles = new SandboxProfileRegistry();
  profiles.register(pptComposeProfile);
  const unused = async (): Promise<never> => { throw new Error('Unexpected persistence'); };
  const execution = createInProcessPresentationBuildExecution();
  const builder = new CodegenDeckBuilder({
    presentationRepo: { getPresentation: async () => null, createPresentation: unused, commitPresentation: unused },
    engine: { assembleDeck: unused }, sandbox: new SandboxService(profiles, createSandboxEvaluatorTestRunner()),
    buildExecution: { async compileComposePayload(payload, measurements) {
      const request = parsePresentationBuildWorkerRequest(structuredClone(
        createPresentationBuildWorkerCompileComposeRequest({ requestId: 'measure', payload, measurements })));
      if (request.type !== 'compile_compose') throw new Error('Wrong message');
      return execution.compileComposePayload(request.payload, request.measurements);
    } },
  });
  const source = `const slide = createSlide({ slideKey: 'p' });
    ${content}
    ${table ? "slide.add(createTable({ x:7, y:1, width:2, height:1, rows:[['A'],['B']] }));" : ''}
    compose({title: 'Flow', slides:[slide], ${paintOrder
      ? 'manualEdits: ' + JSON.stringify({version: 2, slides:[{slideKey: 'p', targets: [], paintOrder}]})
      : ''}});`;
  const deck = await builder.buildDeckSpecFromSource({ nodeId: 'deck', source });
  const model = new RenderModelMapper().fromGeneratedDeck('deck', 1, deck.title, deck, resolveSlideSizeInches(deck.layout));
  applyTextLayoutToRenderModel(model);
  const slide = model.slides[0];
  expect(isSlideRenderModel(slide)).toBe(true);
  const pptx = await materializePresentationPptx(await preparePresentationMaterialization(deck, undefined, {}));
  const xml = await (await JSZip.loadAsync(pptx)).file('ppt/slides/slide1.xml')?.async('text');
  if (!xml) throw new Error('Missing slide');
  return { deck, slide, xml };
}

function textSource(width: number) {
  return `const frame = createFrame({ width: 6, gap: 0.05 });
    frame.add(createText({ editKey: 'title', width: ${width}, fontSize: 14, content: [
      { text: 'Q4 ', style: { fontSize: 42, bold: true } }, { text:'Net revenue' }] }));
    frame.add(createText({ width: 4, fontSize: 14, content: [
      { text: 'Margin ' }, { formula: String.raw\`\\frac{a}{b}\`, style: { fontSize: 28 } }] }));
    frame.add(createText({ width: 4, content:'Next' }));
    slide.add(frame);`;
}

it.each([false, true])('字号和分式在下一行定位前参与测量，附表=%s', async table => {
  const { deck, slide, xml } = await build(textSource(5), table);
  for (const index of [0, 1]) {
    const node = slide.elements[index];
    const allocated = deck.slides[0].spec.elements[index].position;
    expect(node.box.h).toBeCloseTo(allocated.h, 5);
    expect(slide.elements[index + 1].box.y).toBeCloseTo(node.box.y + node.box.h + 0.05, 5);
    // 自由页在导出入口量化到 0.001 英寸。两条写入路径都不能用旧估高。
    const shape = xml.match(/<p:sp>[\s\S]*?<\/p:sp>/g)?.[index];
    expect(Number(/<a:ext [^>]*cy="(\d+)"/.exec(shape ?? '')?.[1]) / 914400).toBeCloseTo(allocated.h, 3);
  }
  expect(slide.elements[0].box.h).toBeCloseTo(0.8, 4);
  expect(xml).toContain('<m:f>');
});

it('拖动改宽后的兄弟位置与相同作者约束重新编译一致', async () => {
  const { slide } = await build(textSource(5));
  const { slide: next } = await build(textSource(1.5));
  const elementId = slide.elements[0].id;
  const preview = projectEditingPreviewSlide(slide, [{ elementId, affectedElementIds: [elementId],
    operation: { op: 'set_text_width', targetKind: 'text', target: { slideKey: 'p', editKey: 'title' }, width: 1.5 } }], await loadYoga());
  expect(next.elements[1].box.y).toBeGreaterThan(slide.elements[1].box.y);
  expect(preview.get(slide.elements[1].id)?.box.y).toBeCloseTo(next.elements[1].box.y, 5);
});

const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==';

it.each(['column', 'row'])('图片主轴按裁剪比例占位，显式零在原生文件仍为零，方向=%s', async direction => {
  const column = direction === 'column';
  const { slide, xml } = await build(`const frame = createFrame({ width: ${column ? 4 : 5}, height:4, flexDirection: '${direction}' });
    frame.add(createImage({src:'${png}', ${column ? "width: '100%'" : 'height: 2'}, crop: { bottom: 0.5 } }));
    frame.add(createText({content:'Caption', width:1, height:0.5}));
    slide.add(frame);
    slide.add(createImage({src:'${png}', width:2, height:0}));`, !column);
  const [image, caption] = slide.elements;
  expect(image.box.w).toBeCloseTo(4);
  expect(image.box.h).toBeCloseTo(2);
  expect(column ? caption.box.y : caption.box.x).toBeCloseTo(column ? 2 : 4);
  const pics = xml.match(/<p:pic>[\s\S]*?<\/p:pic>/g) ?? [];
  expect(pics[0]).toContain('cx="3657600" cy="1828800"');
  expect(pics[1]).toContain('cy="0"');
});

it('调整图层后按原布局分配图片空间，拖动文字改宽与重新编译一致', async () => {
  const row = (width: number) => build(`const frame = createFrame({width: 5, height: 3, flexDirection: 'row'});
    frame.add(createText({editKey: 'title', width: ${width}, content: [{text:'Q4',style:{fontSize:42}}]}));
    frame.add(createImage({editKey: 'photo', src:'${png}', height: 3}));
    slide.add(frame);`, false, ['photo', 'title']);
  const { slide } = await row(3);
  const { slide: next } = await row(2);
  const [image, title] = slide.elements;
  expect(image.kind).toBe('image');
  expect(image.box.w).toBeCloseTo(2);
  expect(next.elements[0].box.w).toBeCloseTo(3);
  const preview = projectEditingPreviewSlide(slide, [{ elementId: title.id, affectedElementIds: [title.id],
    operation: { op: 'set_text_width', targetKind: 'text', target: { slideKey: 'p', editKey: 'title' }, width: 2 } }], await loadYoga());
  expect(preview.get(image.id)?.box).toEqual(next.elements[0].box);
  expect(preview.get(title.id)?.box).toEqual(next.elements[1].box);
});
