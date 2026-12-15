import { describe, expect, it } from 'vitest';
import type {
  GroupRenderNode,
  RenderBox,
  RenderNode,
  RenderSourceSpan,
  ShapeRenderNode,
  TextRenderNode,
} from '../../../types/render';
import {
  collectSourceElementsInRect,
  findSourceElementAtPoint,
  findSourceElementsForSelection,
  selectSourceTargets,
} from './renderNodeSourceSelection';
import { resolveSourceSelectionAvailability } from './sourceSelectionAvailability';
import {
  resolveSourceElementClickSelection,
  resolveSourceMarqueeSelection,
} from './sourceSelectionState';
import { resolveSourceSelectionPromptAnchor } from './sourceSelectionPromptAnchor';
import { resolveStageSurfacePosition } from '../../../shared/stageSurfacePlacement';

const SPAN_1: RenderSourceSpan = { startLine: 1, endLine: 1 };
const SPAN_2: RenderSourceSpan = { startLine: 2, endLine: 4 };

function box(input: Omit<RenderBox, 'unit'>): RenderBox {
  return { ...input, unit: 'in' };
}

function shape(
  id: string,
  shapeBox: RenderBox,
  zIndex: number,
  sourceSpan?: RenderSourceSpan,
  options: { rotation?: number; visible?: boolean } = {},
): ShapeRenderNode {
  return {
    id,
    kind: 'shape',
    box: shapeBox,
    zIndex,
    geometry: { type: 'preset', name: 'rect' },
    sourceSpan,
    rotation: options.rotation,
    visible: options.visible ?? true,
  };
}

function text(
  id: string,
  textBox: RenderBox,
  zIndex: number,
  sourceSpan?: RenderSourceSpan,
): TextRenderNode {
  return {
    id,
    kind: 'text',
    box: textBox,
    zIndex,
    sourceSpan,
    paragraphs: [
      {
        runs: [{ text: 'Quarterly growth' }],
      },
    ],
  };
}

function group(
  id: string,
  groupBox: RenderBox,
  zIndex: number,
  children: readonly RenderNode[],
  sourceSpan?: RenderSourceSpan,
  options: { rotation?: number; visible?: boolean } = {},
): GroupRenderNode {
  return {
    id,
    kind: 'group',
    box: groupBox,
    zIndex,
    children: [...children],
    sourceSpan,
    rotation: options.rotation,
    visible: options.visible ?? true,
  };
}

describe('sourceSelection render-node functions', () => {
  it('hit-tests the topmost source-backed element and ignores synthetic inner nodes', () => {
    const nodes: RenderNode[] = [
      shape('bottom', box({ x: 0, y: 0, w: 4, h: 4 }), 1, SPAN_1),
      shape('top-inner', box({ x: 1, y: 1, w: 2, h: 2 }), 3, SPAN_2),
      shape('top-without-source', box({ x: 1, y: 1, w: 2, h: 2 }), 2),
    ];

    const hit = findSourceElementAtPoint(nodes, { x: 1.5, y: 1.5 });

    expect(hit?.elementId).toBe('bottom');
    expect(hit?.sourceSpan).toEqual(SPAN_1);
  });

  it('uses group-relative child coordinates when hit-testing and building overlay polygons', () => {
    const nodes: RenderNode[] = [
      group(
        'group',
        box({ x: 1, y: 1, w: 4, h: 3 }),
        0,
        [
          shape('child', box({ x: 0.5, y: 0.5, w: 1, h: 1 }), 1, SPAN_1),
        ],
      ),
    ];

    const hit = findSourceElementAtPoint(nodes, { x: 1.75, y: 1.75 });

    expect(hit?.elementId).toBe('child');
    expect(hit?.polygon[0]?.x).toBeCloseTo(1.5);
    expect(hit?.polygon[0]?.y).toBeCloseTo(1.5);
  });

  it('falls back to the source-backed group when the child has no source span', () => {
    const nodes: RenderNode[] = [
      group(
        'source-group',
        box({ x: 1, y: 1, w: 4, h: 3 }),
        0,
        [
          shape('visual-child', box({ x: 0.5, y: 0.5, w: 1, h: 1 }), 1),
        ],
        SPAN_1,
      ),
    ];

    const hit = findSourceElementAtPoint(nodes, { x: 1.75, y: 1.75 });

    expect(hit?.elementId).toBe('source-group');
  });

  it('applies node rotation during hit-testing', () => {
    const nodes: RenderNode[] = [
      shape('rotated', box({ x: 1, y: 1, w: 2, h: 1 }), 0, SPAN_1, { rotation: 90 }),
    ];

    expect(findSourceElementAtPoint(nodes, { x: 2, y: 1.5 })?.elementId).toBe('rotated');
    expect(findSourceElementAtPoint(nodes, { x: 0.5, y: 1.5 })).toBeNull();
  });

  it('collects source-backed elements intersecting a marquee rectangle', () => {
    const nodes: RenderNode[] = [
      shape('inside', box({ x: 1, y: 1, w: 1, h: 1 }), 1, SPAN_1),
      shape('outside', box({ x: 4, y: 4, w: 1, h: 1 }), 2, SPAN_2),
    ];

    const hits = collectSourceElementsInRect(nodes, { x: 0.5, y: 0.5, w: 2, h: 2 });

    expect(hits.map((hit) => hit.elementId)).toEqual(['inside']);
  });

  it('adds a lightweight readable summary for source-backed targets', () => {
    const hit = findSourceElementAtPoint(
      [text('title', box({ x: 1, y: 1, w: 3, h: 1 }), 1, SPAN_1)],
      { x: 1.5, y: 1.5 },
    );

    expect(hit?.summary).toBe('text="Quarterly growth"');
  });
});

describe('sourceSelection availability', () => {
  it('reports why source selection mode cannot be enabled', () => {
    const slide = {
      slideId: 's1',
      index: 0,
      layoutKey: 'freeform',
      background: {},
      elements: [
        shape('a', box({ x: 0, y: 0, w: 1, h: 1 }), 0),
      ],
    };

    const availability = resolveSourceSelectionAvailability({
      renderModel: {
        presentationId: 'deck-1',
        title: 'Deck',
        version: 1,
        sourceKind: 'generated',
        slideSize: { width: 10, height: 5.625, unit: 'in' },
        slides: [slide],
        capabilities: {
          hasSemanticRender: true,
          hasReferencePreview: false,
          hasHitTest: true,
          hasSelection: true,
          canEditSourceSelection: true,
        },
      },
      currentSlideRender: slide,
      currentSlideKonvaCompatible: true,
    });

    expect(availability.canEnableMode).toBe(false);
    expect(availability.reason).toBe('no-source-backed-elements');
    expect(availability.selectableElementCount).toBe(0);
  });

  it('allows source selection mode when the current Konva slide has source-backed elements', () => {
    const slide = {
      slideId: 's1',
      index: 0,
      layoutKey: 'freeform',
      background: {},
      elements: [
        shape('a', box({ x: 0, y: 0, w: 1, h: 1 }), 0, SPAN_1),
      ],
    };

    const availability = resolveSourceSelectionAvailability({
      renderModel: {
        presentationId: 'deck-1',
        title: 'Deck',
        version: 1,
        sourceKind: 'generated',
        slideSize: { width: 10, height: 5.625, unit: 'in' },
        slides: [slide],
        capabilities: {
          hasSemanticRender: true,
          hasReferencePreview: false,
          hasHitTest: true,
          hasSelection: true,
          canEditSourceSelection: true,
        },
      },
      currentSlideRender: slide,
      currentSlideKonvaCompatible: true,
    });

    expect(availability.canEnableMode).toBe(true);
    expect(availability.reason).toBeNull();
    expect(availability.selectableElementCount).toBe(1);
  });
});

describe('sourceSelection prompt anchor', () => {
  const target = findSourceElementAtPoint(
    [shape('near-top', box({ x: 2, y: 0.02, w: 2, h: 0.5 }), 1, SPAN_1)],
    { x: 2.5, y: 0.1 },
  );
  const place = (slideTop: number) => {
    const anchor = resolveSourceSelectionPromptAnchor({
      targets: target ? [target] : [],
      renderScale: 1,
      slideOrigin: { left: 100, top: slideTop },
      stageRect: { left: 40, top: 30, width: 800, height: 600 },
      reservedTop: 56,
    });
    const position = anchor && resolveStageSurfacePosition(anchor, { width: 420, height: 40 }, 'below');
    return anchor && position ? { top: anchor.stageOrigin.top + position.top } : null;
  };

  it('贴在选区下方，滚到命令条后面时停在命令条下沿，整个滚出舞台时收起', () => {
    expect(place(80)?.top).toBeCloseTo(80 + 0.52 * 96 + 12);
    expect(place(20)?.top).toBe(30 + 56);
    expect(place(-200)).toBeNull();
  });
});

describe('sourceSelection state functions', () => {
  it('replaces selection on normal click and toggles on additive click', () => {
    expect(resolveSourceElementClickSelection({
      currentElementIds: ['a', 'b'],
      clickedElementId: 'c',
      additive: false,
    })).toEqual(['c']);

    expect(resolveSourceElementClickSelection({
      currentElementIds: ['a', 'b'],
      clickedElementId: 'b',
      additive: true,
    })).toEqual(['a']);
  });

  it('deduplicates marquee selection while preserving order', () => {
    expect(resolveSourceMarqueeSelection({
      currentElementIds: ['a', 'b'],
      marqueeElementIds: ['b', 'c', 'c'],
      additive: true,
    })).toEqual(['a', 'b', 'c']);
  });
});

describe('findSourceElementsForSelection', () => {
  it('sends a selected object by its own source span, and a Frame without one by the members it paints', () => {
    const nodes = [
      shape('frame-bg', box({ x: 0, y: 0, w: 4, h: 2 }), 1),
      text('frame-label', box({ x: 0.2, y: 0.2, w: 2, h: 0.5 }), 2, SPAN_1),
      shape('badge', box({ x: 5, y: 0, w: 2, h: 1 }), 3, SPAN_2),
    ];
    const targets = findSourceElementsForSelection(nodes, [
      { elementId: 'frame', translationElementIds: ['frame-bg', 'frame-label'] },
      { elementId: 'badge', translationElementIds: ['badge'] },
      { elementId: 'frame-label', translationElementIds: ['frame-label'] },
    ]);
    expect(targets.map(target => [target.elementId, target.sourceSpan])).toEqual([['frame-label', SPAN_1], ['badge', SPAN_2]]);
  });
});


describe('shared AI selection', () => {
  it('uses author selection after source selection is cleared, and resolves source-only selection', () => {
    const nodes = [
      text('title', box({ x: 1, y: 1, w: 2, h: 1 }), 1, SPAN_1),
      shape('badge', box({ x: 4, y: 1, w: 1, h: 1 }), 2, SPAN_2),
    ];
    const manualTargets = [{ elementId: 'title', translationElementIds: ['title'] }];
    expect(selectSourceTargets({ nodes, manualTargets, sourceElementIds: [] }))
      .toMatchObject([{ elementId: 'title', sourceSpan: SPAN_1 }]);
    expect(selectSourceTargets({ nodes, manualTargets, sourceElementIds: ['badge'] }))
      .toMatchObject([{ elementId: 'title' }]);
    expect(selectSourceTargets({ nodes, manualTargets: [], sourceElementIds: ['badge'] }))
      .toMatchObject([{ elementId: 'badge', sourceSpan: SPAN_2 }]);
    expect(selectSourceTargets({ nodes: [], manualTargets, sourceElementIds: [] })).toEqual([]);
  });
});
