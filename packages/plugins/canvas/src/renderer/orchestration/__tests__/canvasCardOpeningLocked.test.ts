import { expect, it, vi } from 'vitest';
import { CanvasTextCardSchema, createCanvasPlainTextDocument } from '@plugin/canvas/shared';
import { createCanvasCardOpening } from '../createCanvasCardOpening';

it('锁定文字卡打开时进入只读阅读器而不申请编辑或报错', async () => {
  const lockedCard = CanvasTextCardSchema.parse({
    id: 'c9',
    type: 'text',
    schemaVersion: 1,
    revision: 1,
    order: 'a0',
    locked: true,
    color: 'white',
    createdBy: { kind: 'user', conversationId: null, runId: null },
    updatedBy: { kind: 'user', conversationId: null, runId: null },
    createdAt: 0,
    updatedAt: 0,
    x: 0,
    y: 0,
    width: 280,
    height: 120,
    parentId: null,
    data: { contentVersion: 1, content: createCanvasPlainTextDocument('只读可复制正文') },
  });
  const openText = vi.fn(async () => {});
  const openLockedText = vi.fn();
  const opened = vi.fn();
  const opening = createCanvasCardOpening({
    kernel: {
      readCamera: () => ({ x: 0, y: 0, zoom: 1 }),
      setCamera: vi.fn(),
      finishTransitions: vi.fn(),
    },
    readCard: id => (id === lockedCard.id ? lockedCard : undefined),
    finish: async () => true,
    cameraChanged: vi.fn(),
    prepare: vi.fn(async () => 'ready' as const),
    openText,
    openLockedText,
    openMedia: vi.fn(),
    openSection: vi.fn(),
    unavailable: vi.fn(),
    opened,
  });

  await opening.open(lockedCard.id);
  expect(openLockedText).toHaveBeenCalledWith(lockedCard);
  expect(openText).not.toHaveBeenCalled();
  expect(opened).toHaveBeenCalledWith(lockedCard.id);
});
