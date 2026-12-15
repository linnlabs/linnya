import { describe, expect, it } from 'vitest';
import { quantizeManualEditGeometry } from './quantizeManualEditGeometry';

describe('quantizeManualEditGeometry', () => {
  it('按比例缩放和粘贴偏移带出的浮点尾数在写源码与投影之前去掉', () => {
    const resize = {
      op: 'set_visual_size' as const,
      target: { slideKey: 'overview', editKey: 'photo' },
      targetKind: 'image' as const,
      visualSize: { width: 4.8, height: 4.8 * (225 / 400) },
    };
    expect(quantizeManualEditGeometry(resize)).toMatchObject({ visualSize: { width: 4.8, height: 2.7 } });
    expect(quantizeManualEditGeometry({ op: 'batch', operations: [resize] }))
      .toMatchObject({ operations: [{ visualSize: { height: 2.7 } }] });
    expect(quantizeManualEditGeometry({ op: 'insert_objects', index: 0, objects: [{
      kind: 'shape', editKey: 'copy', geometry: 'rect', fill: '#336699', content: '',
      box: { x: 1 + 0.2, y: 1.6 + 0.2, w: 2, h: 1 },
    }] })).toMatchObject({ objects: [{ box: { x: 1.2, y: 1.8 } }] });
  });
});
