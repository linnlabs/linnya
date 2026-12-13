// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { RENDERER_UI_THEME_ATTRIBUTE } from '@linnya/renderer-ui/theme';
import { readCanvasChrome } from '../readCanvasChrome';

afterEach(() => {
  vi.restoreAllMocks();
  document.documentElement.removeAttribute(RENDERER_UI_THEME_ATTRIBUTE);
});

it('不透明的主题色可直接交给画布，切换主题时重新取色且无需创建绘图上下文', () => {
  // jsdom 不解析 CSS 变量，这里只提供浏览器已经算好的颜色，不绑定产品配色。
  const computed = document.createElement('span').style;
  const styles = vi.spyOn(window, 'getComputedStyle').mockReturnValue(computed);
  const context = vi.spyOn(HTMLCanvasElement.prototype, 'getContext');
  computed.color = 'rgb(1, 128, 255)';
  const first = readCanvasChrome();
  expect(first.accent).toBe(0x0180ff);
  styles.mockClear();
  expect(readCanvasChrome()).toBe(first);
  expect(styles).not.toHaveBeenCalled();

  document.documentElement.setAttribute(RENDERER_UI_THEME_ATTRIBUTE, 'dark');
  computed.color = 'rgb(255, 32, 0)';
  expect(readCanvasChrome().accent).toBe(0xff2000);
  expect(context).not.toHaveBeenCalled();
});
