import { describe, expect, it } from 'vitest';
import { parseStoredDetailWidth, shouldDetailFloat, widthAfterDrag } from './detailWidth';

describe('详情栏宽度', () => {
  it('初始宽 380 时仍在 916 处切换并排与浮起；拖宽后浮起的临界点随之后移', () => {
    expect(shouldDetailFloat(916, 380)).toBe(false);
    expect(shouldDetailFloat(915, 380)).toBe(true);
    expect(shouldDetailFloat(1000, 560)).toBe(true);
    expect(shouldDetailFloat(1096, 560)).toBe(false);
  });

  it('左缘往左拖变宽，超出范围时停在最窄或最宽', () => {
    expect(widthAfterDrag(380, 1000, 900)).toBe(480);
    expect(widthAfterDrag(380, 1000, 200)).toBe(720);
    expect(widthAfterDrag(380, 1000, 1200)).toBe(320);
  });

  it('本机没存过或存的不是数字时用初始宽，旧的越界值收回范围', () => {
    expect(parseStoredDetailWidth(null)).toBe(380);
    expect(parseStoredDetailWidth('abc')).toBe(380);
    expect(parseStoredDetailWidth('2000')).toBe(720);
    expect(parseStoredDetailWidth('512')).toBe(512);
  });
});
