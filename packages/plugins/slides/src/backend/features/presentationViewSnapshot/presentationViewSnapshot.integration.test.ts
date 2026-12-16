import { beforeEach, expect, it, vi } from 'vitest';
import { PresentationViewSnapshotRuntime } from './orchestration/PresentationViewSnapshotRuntime';
import { makePresentationView } from '../../../shared/presentationViewSnapshot/testing/viewFixture';
import { readPresentationView } from '../../../renderer/features/documentRuntime/orchestration/readPresentationView';
import { ViewVersionMismatchError } from '../../../renderer/features/documentRuntime/definitions/viewVersionMismatchError';
import { ViewReadRequestSchema, type InstalledPresentationView, type ViewHeader, type ViewReadResponse } from '../../../shared/presentationViewSnapshot';
const invoke = vi.hoisted(() => vi.fn());
vi.mock('@plugin/renderer/pluginIpcClient', () => ({ invokeRendererPluginIpc: invoke }));
let view: InstalledPresentationView;
let responses: ViewReadResponse[];
beforeEach(() => { view = makePresentationView(); responses = []; invoke.mockReset(); });
function connect() {
  const runtime = new PresentationViewSnapshotRuntime(async () => {
    const model = view.renderModel;
    if (!model) return { header: { buildState: view.buildState, preview: null, render: null }, renderModel: null };
    const render = { presentationId: model.presentationId, title: model.title, version: model.version,
      sourceKind: model.sourceKind, slideSize: model.slideSize, capabilities: model.capabilities };
    const header: ViewHeader = { buildState: view.buildState, preview: view.preview, render };
    return { header, renderModel: model };
  });
  invoke.mockImplementation(async (_plugin, _channel, request) => {
    const data = await runtime.read(ViewReadRequestSchema.parse(request)); responses.push(data);
    // 真正跨 JSON 边界，禁止原型仅在内存对象间传引用。
    const copied: unknown = JSON.parse(JSON.stringify(data)); return { success: true, data: copied };
  });
  return runtime;
}

it('round-trips the complete view and reuses unchanged page objects with zero new blocks', async () => {
  connect(); const first = await readPresentationView('deck', new Map(), new Map());
  expect(first.installed.renderModel).toEqual(view.renderModel);
  const second = await readPresentationView('deck', first.blocks, first.pages);
  expect(responses.at(-1)?.blocks).toHaveLength(0);
  expect(second.installed.renderModel?.slides[0]).toBe(first.installed.renderModel?.slides[0]);
});

it('reuses duplicated content while replacing page identities and source positions', async () => {
  connect(); const first = await readPresentationView('deck', new Map(), new Map());
  const base = view.renderModel;
  if (!base) throw new Error('Missing fixture');
  const pages = [base.slides[0], base.slides[0], ...base.slides.slice(1)].map((slide, index) => ({
    ...slide, slideId: `s${index + 1}`, index, elements: slide.elements.map(node => ({ ...node,
      id: `s${index + 1}-new`, sourceSpan: { startLine: index * 6 + 2, endLine: index * 6 + 3 },
      authoringRef: { slideKey: `page-${index}`, editKey: 'title', targetKind: 'text' as const },
    })),
  }));
  view = { ...makePresentationView('deck', 2, 4), renderModel: { ...base, version: 2, slides: pages } };
  const second = await readPresentationView('deck', first.blocks, first.pages);
  expect(second.installed.renderModel).toEqual(view.renderModel);
  expect(responses.at(-1)?.blocks.every(block => 'contentHash' in block.value)).toBe(true);
  expect(second.installed.renderModel?.slides[0].elements[0].authoringRef?.slideKey).toBe('page-0');
  expect(second.installed.renderModel?.slides[1].elements[0].authoringRef?.slideKey).toBe('page-1');
});

it('batches cold loads against one immutable snapshot even when another revision is committed between batches', async () => {
  view = makePresentationView('deck', 1, 100);
  if (!view.renderModel) throw new Error('Missing fixture');
  for (const slide of view.renderModel.slides) {
    const node = slide.elements[0]; if (node.kind === 'text') { const run = node.paragraphs[0].runs[0]; if (run && 'text' in run) run.text += 'x'.repeat(4_000); }
  }
  const expected = view.renderModel; connect();
  const original = invoke.getMockImplementation();
  if (!original) throw new Error('Missing transport');
  invoke.mockImplementation(async (...args) => {
    const result = await original(...args); view = makePresentationView('deck', 2); return result;
  });
  const result = await readPresentationView('deck', new Map(), new Map());
  expect(responses.length).toBeGreaterThan(1);
  expect(new Set(responses.map(item => item.snapshotId)).size).toBe(1);
  expect(responses.slice(1).every(item => item.header === null && item.manifest.length === 0)).toBe(true);
  expect(result.installed.renderModel).toEqual(expected);
});

it('rejects a missing or mismatched binding instead of installing a partial revision', async () => {
  connect(); const original = invoke.getMockImplementation(); if (!original) throw new Error('Missing transport');
  invoke.mockImplementation(async (...args) => {
    const response = await original(...args);
    const data = responses[0]; return { ...response, data: { ...data, blocks: data.blocks.slice(1) } };
  });
  await expect(readPresentationView('deck', new Map(), new Map())).rejects.toThrow('content/binding mismatch');
});

it('rejects an old running backend without changing the installed caches, then recovers with the matching backend', async () => {
  connect();
  const installed = await readPresentationView('deck', new Map(), new Map());
  const cachedBlocks = [...installed.blocks.entries()];
  const cachedPages = [...installed.pages.entries()];
  const matchingBackend = invoke.getMockImplementation();
  if (!matchingBackend) throw new Error('Missing backend');
  invoke.mockImplementation(async (...args) => {
    const response = await matchingBackend(...args);
    return { ...response, data: { ...responses.at(-1), formatVersion: 1 } };
  });
  invoke.mockClear();
  await expect(readPresentationView('deck', installed.blocks, installed.pages))
    .rejects.toBeInstanceOf(ViewVersionMismatchError);
  expect(invoke).toHaveBeenCalledTimes(1);
  expect([...installed.blocks.entries()]).toEqual(cachedBlocks);
  expect([...installed.pages.entries()]).toEqual(cachedPages);
  invoke.mockImplementation(matchingBackend);
  const recovered = await readPresentationView('deck', installed.blocks, installed.pages);
  expect(recovered.installed.renderModel).toEqual(view.renderModel);
  expect(recovered.installed.snapshotId).toBe(installed.installed.snapshotId);
});

// 照片稿：每页把同一张照片放两次（满版 + 放大镜细节），再铺一张纸纹背景。
// 按出现次数内联时 24 页 × 2 × 3 MiB 远超 64 MiB 预算；按不同图片计只有约 4 MiB。
const PHOTO = `data:image/jpeg;base64,${'A'.repeat(3 * 1024 * 1024)}`;
const PAPER = `data:image/png;base64,${'B'.repeat(1024 * 1024)}`;
function photoDeck(revision: number): InstalledPresentationView {
  const base = makePresentationView('deck', revision, 24);
  const model = base.renderModel;
  if (!model) throw new Error('Missing fixture');
  const slides = model.slides.map(slide => ({ ...slide,
    background: { ...slide.background, imageSrc: PAPER, imageFit: 'tile' as const },
    elements: [...slide.elements,
      { id: `${slide.slideId}-photo`, kind: 'image' as const, box: { x: 0, y: 0, w: 10, h: 5.625, unit: 'in' as const },
        zIndex: 1, assetRef: { type: 'data' as const, dataUri: PHOTO }, fitMode: 'cover' as const },
      { id: `${slide.slideId}-detail`, kind: 'image' as const, box: { x: 7, y: 3, w: 2, h: 2, unit: 'in' as const },
        zIndex: 2, assetRef: { type: 'data' as const, dataUri: PHOTO }, maskShape: 'circle' as const,
        crop: { top: 0.3, right: 0.4, bottom: 0.4, left: 0.3 } },
    ] }));
  return { ...base, renderModel: { ...model, slides } };
}
const imageBlocks = (response: ViewReadResponse | undefined) => (response?.blocks ?? []).filter(block => 'dataUri' in block.value);

it('sends each photo once however many pages reuse it, so a photo-heavy deck opens within the snapshot budget', async () => {
  view = photoDeck(1); connect();
  const result = await readPresentationView('deck', new Map(), new Map());
  expect(result.installed.renderModel).toEqual(view.renderModel);
  const sent = responses.flatMap(response => imageBlocks(response).map(block => block.value.dataUri));
  expect(sent).toHaveLength(2);
  expect(new Set(sent)).toEqual(new Set([PHOTO, PAPER]));
  const transferred = responses.reduce((sum, response) => sum + JSON.stringify(response).length, 0);
  expect(transferred).toBeLessThan(6 * 1024 * 1024);
});

it('editing the text on one photo page resends only that page, never the photos', async () => {
  view = photoDeck(1); connect();
  const first = await readPresentationView('deck', new Map(), new Map());
  const next = photoDeck(2);
  const text = next.renderModel?.slides[0].elements[0];
  if (text?.kind !== 'text') throw new Error('Missing fixture text');
  const run = text.paragraphs[0].runs[0];
  if (!run || !('text' in run)) throw new Error('Missing fixture text run');
  run.text = 'Edited caption';
  view = next;
  const second = await readPresentationView('deck', first.blocks, first.pages);
  expect(second.installed.renderModel).toEqual(view.renderModel);
  expect(imageBlocks(responses.at(-1))).toHaveLength(0);
  expect(responses.at(-1)?.blocks).toHaveLength(2);
  expect(second.installed.renderModel?.slides[1]).toBe(first.installed.renderModel?.slides[1]);
});

it('rejects a page whose photo block is missing instead of installing it without the photo', async () => {
  view = photoDeck(1); connect();
  const original = invoke.getMockImplementation(); if (!original) throw new Error('Missing transport');
  invoke.mockImplementation(async (...args) => {
    const response = await original(...args);
    const data = responses.at(-1); if (!data) throw new Error('Missing response');
    return { ...response, data: { ...data, blocks: data.blocks.filter(block => block.value.dataUri !== PHOTO) } };
  });
  await expect(readPresentationView('deck', new Map(), new Map())).rejects.toThrow('image block is missing');
});
