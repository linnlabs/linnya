// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useAnnotationLayoutManager } from './AnnoLayoutManager';
import { createPanelOverlapDetector } from './PanelOverlapDetector';

function createElementWithRect({ right, left = 0, top = 0, height = 20 }) {
  const element = document.createElement('div');
  Object.defineProperty(element, 'offsetTop', {
    configurable: true,
    value: top,
  });
  element.getBoundingClientRect = vi.fn(() => ({
    x: left,
    y: top,
    top,
    left,
    right,
    bottom: top + height,
    width: right - left,
    height,
    toJSON: () => ({}),
  }));
  return element;
}

function createPanelFinder({ blockElement, annotationLayer }) {
  return {
    findBlockElement: vi.fn(() => blockElement),
    findAnnotationLayer: vi.fn(() => annotationLayer),
    findEditorRoot: vi.fn(() => document.createElement('div')),
    findEditorShell: vi.fn(() => document.createElement('div')),
    findAnnotationPanel: vi.fn(() => null),
    getElementRect: vi.fn((element) => element.getBoundingClientRect()),
  };
}

function createAnnotationStore(annotation) {
  const annotations = [annotation];

  return {
    annotations: { value: annotations },
    getAnnotationById: vi.fn((id) => annotations.find((item) => item.id === id) ?? null),
    updateAnnotation: vi.fn(async (id, patch) => {
      const target = annotations.find((item) => item.id === id);
      if (target) Object.assign(target, patch);
      return true;
    }),
  };
}

describe('PanelOverlapDetector', () => {
  beforeEach(() => {
    globalThis.IntersectionObserver = class {
      observe = vi.fn();
      unobserve = vi.fn();
      disconnect = vi.fn();
    };
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('卡片不排整列，挂载列后按前序底边避让，重挂载采用新的实际高度', async () => {
    const wrapper = document.createElement('div');
    wrapper.className = 'scroll-content-wrapper';
    const root = document.createElement('div');
    const layer = createElementWithRect({ right: 800 });
    layer.className = 'annotation-layer';
    wrapper.append(root, layer);
    const items = ['a', 'b', 'c'].map((id, index) => {
      const block = document.createElement('div');
      block.className = 'root-block-outer';
      block.dataset.id = id;
      const body = createElementWithRect({ right: 700, top: 50 + 20 * index });
      body.className = 'root-block';
      block.append(body);
      root.append(block);
      return { id, blockId: id, state: index === 1 ? 'editing' : 'confirmed', position: { top: 0, left: 0 } };
    });
    const store = createAnnotationStore(items[0]);
    store.annotations.value.push(...items.slice(1));
    const manager = useAnnotationLayoutManager({ editor: { view: { dom: root } }, annotationStore: store });
    await manager.handleOverlapsOnly();
    await manager.recalculateAllPositions();
    expect(store.updateAnnotation).not.toHaveBeenCalled();
    expect(manager.calculateInitialPositionCSS('a')).toMatchObject({ top: '50px' });

    const mount = heights => layer.replaceChildren(...items.map(({ id }, index) => {
      const panel = createElementWithRect({ right: 800, height: heights[index] });
      panel.className = 'annotation-panel';
      panel.dataset.annotationId = id;
      return panel;
    }));
    mount([100, 40, 20]);
    await manager.recalculateAllPositions();
    expect(items.map(item => item.position.top)).toEqual([50, 160, 210]);
    mount([20, 80, 20]);
    await manager.recalculateAllPositions();
    expect(items.map(item => item.position.top)).toEqual([50, 80, 170]);
    // 同一列从宽档缩到窄档，第一条批注换行把后面的草稿一起推下。
    const first = layer.firstElementChild;
    Object.defineProperty(first, 'offsetWidth', { value: 210 });
    first.getBoundingClientRect.mockReturnValue({ height: 60 });
    await manager.recalculateAllPositions(false);
    expect(items.map(item => item.position.top)).toEqual([50, 120, 210]);
    store.updateAnnotation.mockClear();
    await manager.handleOverlapsOnly();
    expect(store.updateAnnotation).not.toHaveBeenCalled();
    manager.cleanup();
  });

  it('normalizes stale left back to the annotation handle anchor while resolving overlaps', async () => {
    const blockElement = createElementWithRect({ left: 0, right: 1300, top: 88 });
    blockElement.className = 'root-block-outer';
    const rootBlockBodyElement = createElementWithRect({ left: 240, right: 740, top: 88 });
    rootBlockBodyElement.className = 'root-block';
    blockElement.append(rootBlockBodyElement);
    const annotationLayer = createElementWithRect({ left: 140, right: 1140 });
    const annotation = {
      id: 'annotation-a',
      blockId: 'root-a',
      state: 'active',
      position: { top: 88, left: 1200 },
    };
    const annotationStore = createAnnotationStore(annotation);
    const detector = createPanelOverlapDetector(
      createPanelFinder({ blockElement, annotationLayer }),
      annotationStore,
      null
    );

    await detector.handlePanelOverlaps();

    expect(annotationStore.updateAnnotation).toHaveBeenCalledWith('annotation-a', {
      position: { top: 88, left: 638 },
    });
    expect(annotation.position).toEqual({ top: 88, left: 638 });
  });

  it('repairs a stale creating annotation left during overlap handling', async () => {
    const blockElement = createElementWithRect({ left: 0, right: 1300, top: 88 });
    blockElement.className = 'root-block-outer';
    const rootBlockBodyElement = createElementWithRect({ left: 240, right: 740, top: 88 });
    rootBlockBodyElement.className = 'root-block';
    blockElement.append(rootBlockBodyElement);
    const annotationLayer = createElementWithRect({ left: 140, right: 1140 });
    const annotation = {
      id: 'annotation-a',
      blockId: 'root-a',
      state: 'creating',
      position: { top: 88, left: 1200 },
    };
    const annotationStore = createAnnotationStore(annotation);
    const detector = createPanelOverlapDetector(
      createPanelFinder({ blockElement, annotationLayer }),
      annotationStore,
      null
    );

    await detector.handlePanelOverlaps();

    expect(annotationStore.updateAnnotation).toHaveBeenCalledWith('annotation-a', {
      position: { top: 88, left: 638 },
    });
    expect(annotation.position).toEqual({ top: 88, left: 638 });
  });
});
