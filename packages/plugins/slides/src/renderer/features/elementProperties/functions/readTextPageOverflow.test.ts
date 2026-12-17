import { describe, expect, it } from 'vitest';
import type { ManualEditableTarget } from '../../manualEditing/selection';
import {
  ELEMENT_PROPERTY_MESSAGE_CATALOG,
  type ElementPropertyMessageKey,
  type ElementPropertyMessageResolver,
} from '../definitions/elementPropertyMessageCatalog';
import {
  formatTextPageOverflowMessage,
  readTextPageOverflow,
  type SlidePageSize,
} from './readTextPageOverflow';

const PAGE: SlidePageSize = { width: 13.333, height: 7.5 };

function createTarget(
  bounds: ManualEditableTarget['bounds'],
  targetKind: ManualEditableTarget['targetKind'] = 'text',
): Pick<ManualEditableTarget, 'targetKind' | 'bounds'> {
  return { targetKind, bounds };
}

function createCatalogResolver(locale: 'zh-CN' | 'en-US'): ElementPropertyMessageResolver {
  const catalog = ELEMENT_PROPERTY_MESSAGE_CATALOG.catalogs[locale] ?? {};
  return (key: ElementPropertyMessageKey, params) => {
    const template = catalog[key] ?? key;
    if (!params) return template;
    return Object.entries(params).reduce(
      (text, [name, value]) => text.replaceAll(`{${name}}`, String(value)),
      template,
    );
  };
}

describe('readTextPageOverflow', () => {
  it('检测四条边的页面溢出并输出中英文文案', () => {
    const zh = createCatalogResolver('zh-CN');
    const en = createCatalogResolver('en-US');

    const top = readTextPageOverflow(createTarget({ x: 1, y: -0.6, w: 4, h: 2 }), PAGE);
    const right = readTextPageOverflow(createTarget({ x: 10.5, y: 1, w: 4.033, h: 2 }), PAGE);
    const bottom = readTextPageOverflow(createTarget({ x: 1, y: 1.5, w: 5, h: 8.3 }), PAGE);
    const left = readTextPageOverflow(createTarget({ x: -1.25, y: 1, w: 4, h: 2 }), PAGE);

    expect(top).toEqual({ side: 'top', inches: expect.closeTo(0.6) });
    expect(right).toEqual({ side: 'right', inches: expect.closeTo(1.2) });
    expect(bottom).toEqual({ side: 'bottom', inches: expect.closeTo(2.3) });
    expect(left).toEqual({ side: 'left', inches: expect.closeTo(1.25) });
    if (!top || !right || !bottom || !left) throw new Error('Expected overflow on all four sides');

    expect(formatTextPageOverflowMessage(top, zh)).toBe('超出页面顶部 0.6 英寸');
    expect(formatTextPageOverflowMessage(right, zh)).toBe('超出页面右侧 1.2 英寸');
    expect(formatTextPageOverflowMessage(bottom, zh)).toBe('超出页面底部 2.3 英寸');
    expect(formatTextPageOverflowMessage(left, zh)).toBe('超出页面左侧 1.3 英寸');

    expect(formatTextPageOverflowMessage(top, en)).toBe('Overflows slide top by 0.6 in');
    expect(formatTextPageOverflowMessage(right, en)).toBe('Overflows slide right by 1.2 in');
    expect(formatTextPageOverflowMessage(bottom, en)).toBe('Overflows slide bottom by 2.3 in');
    expect(formatTextPageOverflowMessage(left, en)).toBe('Overflows slide left by 1.3 in');
  });

  it('超出不到 0.05 英寸时不提示', () => {
    expect(readTextPageOverflow(createTarget({ x: 1, y: 1, w: 4, h: 3 }), PAGE)).toBeNull();
    expect(readTextPageOverflow(createTarget({ x: 1, y: 1.5, w: 5, h: 6.04 }), PAGE)).toBeNull();
    expect(readTextPageOverflow(createTarget({ x: 1, y: 1.5, w: 5, h: 6.06 }), PAGE)?.side).toBe('bottom');
  });

  it('同时超出多条边时只返回超出最多的那一边', () => {
    expect(readTextPageOverflow(createTarget({ x: -0.4, y: 6.0, w: 15.0, h: 3.5 }), PAGE))
      .toEqual({ side: 'bottom', inches: expect.closeTo(2) });
    expect(readTextPageOverflow(createTarget({ x: -2.4, y: -0.8, w: 16.5, h: 9.0 }), PAGE))
      .toEqual({ side: 'left', inches: expect.closeTo(2.4) });
    expect(readTextPageOverflow(createTarget({ x: 10.0, y: -1.8, w: 5.533, h: 3.0 }), PAGE))
      .toEqual({ side: 'right', inches: expect.closeTo(2.2) });
    expect(readTextPageOverflow(createTarget({ x: -0.5, y: -3.1, w: 5.0, h: 4.0 }), PAGE))
      .toEqual({ side: 'top', inches: expect.closeTo(3.1) });
  });

  it('不对图片、形状、Frame 等非文字框对象提示', () => {
    const overflowingBounds = { x: -1, y: 6, w: 15, h: 5 };
    const nonTextKinds: readonly ManualEditableTarget['targetKind'][] = [
      'image',
      'shape',
      'frame',
      'chart',
      'table',
      'svgGraphic',
      'formula',
    ];
    for (const kind of nonTextKinds) {
      expect(readTextPageOverflow(createTarget(overflowingBounds, kind), PAGE)).toBeNull();
    }
  });
});
