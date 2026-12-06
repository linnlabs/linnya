import { expect, it } from 'vitest';
import {
  CanvasSectionCardSchema,
  CanvasTextCardSchema,
  createCanvasPlainTextDocument,
} from '@plugin/canvas/shared';
import {
  quickCreateConnectedPoint,
  resolveCanvasConnectionLanding,
  resolveQuickCreateTarget,
} from '../functions/canvasConnectionPreview';

const meta = {
  schemaVersion: 1,
  revision: 1,
  order: 'a0',
  locked: false,
  color: 'white' as const,
  createdBy: { kind: 'user' as const, conversationId: null, runId: null },
  updatedBy: { kind: 'user' as const, conversationId: null, runId: null },
  createdAt: 0,
  updatedAt: 0,
};

const textCard = (id: string, x: number, y: number, width = 280, height = 100) =>
  CanvasTextCardSchema.parse({
    ...meta,
    id,
    type: 'text',
    x,
    y,
    width,
    height,
    parentId: null,
    data: { contentVersion: 1, content: createCanvasPlainTextDocument(id) },
  });

const sectionCard = (id: string, x: number, y: number, width = 600, height = 400) =>
  CanvasSectionCardSchema.parse({
    ...meta,
    id,
    type: 'section',
    x,
    y,
    width,
    height,
    parentId: null,
    data: { title: id },
  });

it('拖动连线靠近目标卡时吸附到实际边中点落点，忽略分区与空白处', () => {
  const target = textCard('c2', 400, 100, 200, 120);
  const section = sectionCard('c99', 0, 0, 800, 500);
  expect(
    resolveCanvasConnectionLanding({
      origin: { x: 100, y: 160 },
      point: { x: 450, y: 160 },
      target,
      zoom: 1,
      inset: 0,
    })
  ).toEqual({
    point: { x: 400, y: 160 },
    target,
    targetSide: 'left',
    snapped: true,
  });
  expect(
    resolveCanvasConnectionLanding({
      origin: { x: 100, y: 160 },
      point: { x: 500, y: 102 },
      target,
      zoom: 1,
      inset: 0,
    })
  ).toEqual({
    point: { x: 500, y: 100 },
    target,
    targetSide: 'top',
    snapped: true,
  });
  expect(
    resolveCanvasConnectionLanding({
      origin: { x: 100, y: 160 },
      point: { x: 300, y: 200 },
      target: section,
      zoom: 1,
      inset: 0,
    })
  ).toEqual({
    point: { x: 300, y: 200 },
    target: null,
    targetSide: null,
    snapped: false,
  });
});

it('点击外置加号在对应方向64px处速建相连卡片，重复点击自动错开不堆叠', () => {
  const source = textCard('c1', 100, 100, 200, 100);
  expect(quickCreateConnectedPoint(source, 'right', [source])).toEqual({ x: 364, y: 150 });
  expect(quickCreateConnectedPoint(source, 'left', [source])).toEqual({ x: 36, y: 150 });
  expect(quickCreateConnectedPoint(source, 'bottom', [source])).toEqual({ x: 200, y: 264 });
  expect(quickCreateConnectedPoint(source, 'top', [source])).toEqual({ x: 200, y: 36 });

  const blocker = textCard('c2', 364, 118, 280, 64);
  const staggered = resolveQuickCreateTarget(
    { kind: 'card', cardId: source.id, side: 'right' },
    [source, blocker],
    [source, blocker]
  );
  expect(staggered).toEqual({ x: 364, y: 242 });
});
