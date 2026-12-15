import { effectScope, ref } from 'vue';
import { describe, expect, it } from 'vitest';
import type { ManualEditableTarget } from '../../manualEditing/selection';
import type { ElementPropertyOperation } from '../definitions/elementPropertyTypes';
import { useElementPropertyFields } from './useElementPropertyFields';

// 由选区多边形算出的可见高度带浮点误差，与探索测试里插入 480×216 图片后的实测值一致。
const image: ManualEditableTarget = {
  elementId: 'photo', nodeKind: 'image', targetKind: 'image', capabilities: ['translate', 'set_visual_size'],
  authoringRef: { slideKey: 'overview', editKey: 'photo' }, authoringAncestorRefs: [],
  bounds: { x: 1, y: 1.4625, w: 6, h: 2.7 },
  polygon: [{ x: 1, y: 1.4625 }, { x: 7, y: 1.4625 }, { x: 7, y: 4.1625 }, { x: 1, y: 4.1625 }],
  translationElementIds: ['photo'], visualSize: { width: 6, height: 4.1625 - 1.4625 },
};

function mountFields() {
  const submitted: ElementPropertyOperation[] = [];
  const fields = effectScope().run(() => useElementPropertyFields({
    target: ref(image), busy: ref(false), submit: operation => { submitted.push(operation); },
  }));
  if (!fields) throw new Error('Fields were not created');
  return { fields, submitted };
}

describe('尺寸框的显示值', () => {
  it('显示取整后的英寸，原样确认不会提交一次修改', () => {
    const { fields, submitted } = mountFields();
    expect(fields.height.value).toBe(2.7);
    expect(fields.width.value).toBe(6);
    fields.commitNumber('height');
    expect(submitted).toEqual([]);
  });

  it('改高度时图片仍按实际比例换算宽度', () => {
    const { fields, submitted } = mountFields();
    fields.height.value = 5.4;
    fields.commitNumber('height');
    expect(submitted).toHaveLength(1);
    const [operation] = submitted;
    expect(operation?.op).toBe('set_visual_size');
    if (operation?.op !== 'set_visual_size') return;
    expect(operation.visualSize.height).toBe(5.4);
    expect(operation.visualSize.width).toBeCloseTo(12, 6);
  });
});
