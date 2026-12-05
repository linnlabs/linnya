import { shallowRef } from 'vue';
import { expect, it, vi } from 'vitest';
import {
  CANVAS_SECTION_DEFAULT_HEIGHT,
  CANVAS_SECTION_DEFAULT_WIDTH,
  CanvasCardIdSchema,
  type CanvasDocumentSnapshot,
} from '@plugin/canvas/shared';
import type { CanvasDocumentSession } from '../../canvasDocument';
import { createCanvasSectionEditing } from '../orchestration/createCanvasSectionEditing';

const sectionId = CanvasCardIdSchema.parse('c7');

it('在空白处新建分区：按默认尺寸落在给定位置，不带成员，随后选中并进入标题编辑', async () => {
  const snapshot = shallowRef<CanvasDocumentSnapshot | null>({
    schemaVersion: 1,
    documentId: 'doc',
    sequence: 0,
    elements: [],
  });
  const commit = vi.fn(async (operations: readonly unknown[]) => {
    // 提交返回时，正式快照里已经有这个分区；标题编辑从快照读它。
    snapshot.value = {
      schemaVersion: 1,
      documentId: 'doc',
      sequence: 1,
      elements: [
        {
          id: sectionId,
          type: 'section',
          x: 120,
          y: 80,
          width: CANVAS_SECTION_DEFAULT_WIDTH,
          height: CANVAS_SECTION_DEFAULT_HEIGHT,
          zIndex: 0,
          revision: 1,
          color: 'white',
          locked: false,
          data: { title: '' },
        },
      ],
    } as unknown as CanvasDocumentSnapshot;
    return { refs: { $section: sectionId }, operations };
  });
  const select = vi.fn(async () => {});
  const editing = createCanvasSectionEditing({
    session: { state: { snapshot }, commit } as unknown as CanvasDocumentSession,
    select,
    readDark: () => false,
  });

  await editing.create({ x: 120, y: 80 });

  expect(commit).toHaveBeenCalledExactlyOnceWith([
    {
      op: 'addSection',
      ref: '$section',
      title: '',
      x: 120,
      y: 80,
      width: CANVAS_SECTION_DEFAULT_WIDTH,
      height: CANVAS_SECTION_DEFAULT_HEIGHT,
      members: [],
    },
  ]);
  expect(select).toHaveBeenCalledExactlyOnceWith([sectionId]);
  expect(editing.state.draft.value).toEqual({ id: sectionId, value: '' });

  // 工具条新建没有点击位置：按默认尺寸向页面要落点，左上角放在给回的空地上。
  const place = vi.fn(() => ({ x: 640, y: 360 }));
  await editing.createInView(place);
  expect(place).toHaveBeenCalledExactlyOnceWith({
    width: CANVAS_SECTION_DEFAULT_WIDTH,
    height: CANVAS_SECTION_DEFAULT_HEIGHT,
  });
  expect(commit).toHaveBeenLastCalledWith([
    expect.objectContaining({ op: 'addSection', x: 640, y: 360, members: [] }),
  ]);
});
