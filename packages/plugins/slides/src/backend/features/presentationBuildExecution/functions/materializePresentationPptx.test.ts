import { crc32, deflateSync } from 'node:zlib';
import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import type { DeckSpec, FreeformElement } from '@plugin/slides/shared';

import { materializePresentationPptx } from './materializePresentationPptx';
import { encodePresentationMaterializationInput, readPresentationMaterializationInput } from './presentationMaterializationCodec';
import {
  createPresentationBuildWorkerMaterializeRequest,
  parsePresentationBuildWorkerRequest,
} from './presentationBuildWorkerCodec';
import { PRESENTATION_BUILD_MATERIALIZATION_JSON_MAX_BYTES } from '../definitions/presentationBuildWorkerProtocol';
import { preparePresentationMaterialization } from '../orchestration/preparePresentationMaterialization';
import { measureJsonBytes } from '../../../sandbox/sandboxJson';
import { PptxValidator } from '../../../engine/pptx/PptxValidator';
import { compileFlexInput } from '../../../codegen/compose/flex-layout/FlexLayoutCompiler';
import { initYoga } from '../../../codegen/compose/flex-layout/YogaAdapter';
import { buildDeckSpecFromDirectInput } from '../../../codegen/compose/presentationComposeInput';
import { RenderModelMapper } from '../../../engine/parser/RenderModelMapper';
import { LayoutLint } from '../../../engine/quality/LayoutLint';
import { renderModelToLintInfo } from '../../../engine/quality/renderModelToLintInfo';

/** 合法 PNG：IDAT 用不压缩的 deflate，字节数≈像素数×3，用来造出真实大小的照片。 */
function storedPng(width: number, height: number, shade: number): Buffer {
  const chunk = (type: string, data: Buffer): Buffer => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.byteLength);
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.writeUInt8(8, 8);
  header.writeUInt8(2, 9);
  const row = Buffer.alloc(1 + width * 3, shade);
  row[0] = 0;
  const pixels = Buffer.concat(Array.from({ length: height }, () => row));
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(pixels, { level: 0 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function dataUriOf(source: unknown): string[] {
  return typeof source === 'object' && source !== null && 'kind' in source
    && source.kind === 'data_uri' && 'dataUri' in source && typeof source.dataUri === 'string'
    ? [source.dataUri]
    : [];
}

function imageDataUris(deckSpec: DeckSpec): string[] {
  return deckSpec.slides.flatMap(slide => [
    ...dataUriOf(slide.spec.background?.image),
    ...slide.spec.elements.flatMap(element => (
      element.type === 'image' ? dataUriOf(element.src) : []
    )),
  ]);
}

describe('materializePresentationPptx', () => {
  it('同一张照片切成多条时，写入不超传输上限，PPTX 里每张图只存一份', async () => {
    const photo = storedPng(1700, 1250, 0x6c);
    const logo = storedPng(64, 64, 0xe0);
    const strips: FreeformElement[] = Array.from({ length: 9 }, (_, index) => ({
      type: 'image',
      position: { x: 0.2 + index * 1.05, y: 0.4, w: 1, h: 4.8 },
      src: { kind: 'generated_asset', assetId: 'photo' },
      crop: { left: index / 9, right: (8 - index) / 9, top: 0, bottom: 0 },
    }));
    const deckSpec: DeckSpec = {
      title: 'Photo strips',
      layout: '16x9',
      slides: [{
        slideNumber: 1,
        spec: {
          type: 'freeform',
          background: { image: { kind: 'generated_asset', assetId: 'photo' } },
          elements: strips,
        },
      }, {
        slideNumber: 2,
        spec: {
          type: 'freeform',
          elements: [{
            type: 'image',
            position: { x: 1, y: 1, w: 4, h: 3 },
            src: { kind: 'generated_asset', assetId: 'photo' },
          }, {
            type: 'image',
            position: { x: 6, y: 1, w: 1, h: 1 },
            src: { kind: 'generated_asset', assetId: 'logo' },
          }],
        },
      }],
    };
    const bytesByAssetId = new Map([['photo', photo], ['logo', logo]]);
    const prepared = await preparePresentationMaterialization(deckSpec, undefined, {
      imageSourceResolver: {
        async resolveImageSource(source) {
          const bytes = source.kind === 'generated_asset' ? bytesByAssetId.get(source.assetId) : undefined;
          if (!bytes) throw new Error('Unexpected image source in fixture.');
          return { kind: 'data_uri', dataUri: `data:image/png;base64,${bytes.toString('base64')}` };
        },
      },
    });
    // 逐元素内嵌时 11 份照片的 base64 超过 64MiB，这是修复前作者缩图才能写入的场景。
    expect(measureJsonBytes(prepared.deckSpec)).toBeGreaterThan(PRESENTATION_BUILD_MATERIALIZATION_JSON_MAX_BYTES);

    const request = createPresentationBuildWorkerMaterializeRequest({
      requestId: 'request-photo-strips',
      materialization: prepared,
    });
    expect(request.images).toHaveLength(2);
    const received = parsePresentationBuildWorkerRequest(request);
    if (received.type !== 'materialize') throw new Error('Expected a materialize request.');
    const input = readPresentationMaterializationInput(received);
    expect(imageDataUris(input.deckSpec)).toEqual(imageDataUris(prepared.deckSpec));

    const buffer = Buffer.from(await materializePresentationPptx(input));
    const zip = await JSZip.loadAsync(buffer);
    const mediaParts = Object.keys(zip.files).filter(path => /^ppt\/media\/[^/]+$/.test(path));
    const mediaBytes = await Promise.all(mediaParts.map(path => zip.file(path)!.async('nodebuffer')));
    expect(mediaBytes.filter(bytes => bytes.equals(photo))).toHaveLength(1);
    expect(mediaBytes.filter(bytes => bytes.equals(logo))).toHaveLength(1);
    expect(mediaParts).toHaveLength(2);
    const validation = await new PptxValidator().validate(buffer);
    expect(validation.errors).toEqual([]);
    const slide1Rels = await zip.file('ppt/slides/_rels/slide1.xml.rels')!.async('text');
    expect(slide1Rels.match(/Type="[^"]+\/image"/g)).toHaveLength(10);
    // 这条用例要证明逐元素内嵌会超过 64MiB 传输上限，照片只能做得这么大；耗时主要是生成 PPTX 时
    // 用纯 JS 压缩约 6MB 的图片（本机约 1.1s，整条 1.2–2.3s）。GitHub 机器慢 4–5 倍，默认 5 秒会偶发超时。
  }, 30_000);

  it('拥挤布局的零高度保留到 PPTX、预览和 Inspect，不误报 worker 合同故障', async () => {
    await initYoga();
    const compiled = compileFlexInput({
      title: 'Collapsed layout',
      slides: [{ _type: 'Slide', children: [{
        _type: 'View', height: 0.2, padding: 0.2, flexDirection: 'column',
        children: [
          { _type: 'Text', content: 'Crowded heading', flex: 1, height: 0.26, _sourceSpan: { startLine: 4, endLine: 4 } },
          { _type: 'Table', rows: [['Category', 'Amount'], ['A', '10']], flex: 1, height: 1, _sourceSpan: { startLine: 5, endLine: 5 } },
        ],
      }] }],
    });
    if (!compiled.input) throw new Error(compiled.error);
    const deckSpec = buildDeckSpecFromDirectInput(compiled.input);
    expect(deckSpec.slides[0].spec.elements.map(e => e.position.h)).toEqual([0, 0]);
    const input = readPresentationMaterializationInput(encodePresentationMaterializationInput({
      deckSpec, svgAssets: [], shapeTextAutofit: [[]], svgFallbacks: [],
    }));
    const zip = await JSZip.loadAsync(await materializePresentationPptx(input));
    const slideXml = await zip.file('ppt/slides/slide1.xml')?.async('text');
    expect(slideXml).toContain('Crowded heading');
    expect(slideXml).toContain('Category');

    const model = new RenderModelMapper().fromGeneratedDeck('deck', 1, deckSpec.title, input.deckSpec, { width: 10, height: 5.625 });
    expect(model.slides[0].elements.map(e => e.box.h)).toEqual([0, 0]);
    expect(model.slides[0].elements[0].sourceSpan).toMatchObject({ startLine: 4 });
    const issues = new LayoutLint().lint(renderModelToLintInfo(model)).issues;
    expect(issues.filter(i => i.code === 'zero_sized_renderable')).toHaveLength(2);
    expect(issues).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: 'zero_sized_renderable', evidence: expect.objectContaining({ zeroAxes: ['vertical'] }) }),
    ]));

    const invalidDeck = structuredClone(deckSpec);
    invalidDeck.slides[0].spec.elements[0].position.h = -1;
    expect(() => encodePresentationMaterializationInput({ deckSpec: invalidDeck, svgAssets: [], shapeTextAutofit: [[]], svgFallbacks: [] })).toThrow('deck spec is invalid');
  });

  it('builds and sanitizes a real PPTX package from a self-contained DTO', async () => {
    const buffer = await materializePresentationPptx({
      deckSpec: {
        title: 'Worker materialization',
        layout: '16x9',
        slides: [{
          slideNumber: 1,
          spec: {
            type: 'freeform',
            elements: [{
              type: 'text',
              position: { x: 1, y: 1, w: 4, h: 1 },
              content: 'PPTX work runs outside the App Server event loop.',
              style: { fontSize: 24, color: '#223344' },
            }],
          },
        }],
      },
      svgAssets: [],
      shapeTextAutofit: [[]], svgFallbacks: [],
    });

    const zip = await JSZip.loadAsync(buffer);
    expect(zip.file('[Content_Types].xml')).not.toBeNull();
    const slideXml = await zip.file('ppt/slides/slide1.xml')?.async('text');
    expect(slideXml).toContain('PPTX work runs outside the App Server event loop.');
  });
});
