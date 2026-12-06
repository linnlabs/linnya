// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { effectScope, nextTick, ref } from 'vue';
import { useAnchoredPosition } from '../src';

afterEach(() => { vi.restoreAllMocks(); document.body.innerHTML = ''; });

it('锚点元素被移出文档后浮层停在原处，不被甩到窗口左上角', async () => {
  // 引用卡片开着时，所在段落被 AI 改写重绘，锚点元素就换了一个：旧元素的矩形全是 0。
  Object.defineProperty(document.documentElement, 'clientWidth', { value: 1400, configurable: true });
  Object.defineProperty(document.documentElement, 'clientHeight', { value: 900, configurable: true });
  const anchor = document.createElement('span');
  const floating = document.createElement('div');
  document.body.append(anchor, floating);
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    if (this === anchor) return anchor.isConnected ? new DOMRect(300, 200, 40, 20) : new DOMRect(0, 0, 0, 0);
    if (this === floating) return new DOMRect(0, 0, 320, 180);
    return new DOMRect(0, 0, 0, 0);
  });
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (this: HTMLElement) {
    return this === floating ? 320 : 0;
  });
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
    return this === floating ? 180 : 0;
  });

  const scope = effectScope();
  const anchored = scope.run(() => useAnchoredPosition({
    anchor: ref(anchor), floating: ref(floating), open: ref(true),
    placement: { side: 'bottom', align: 'start', gap: 8 },
  }));
  if (!anchored) throw new Error('useAnchoredPosition did not run');
  await anchored.update();
  expect(anchored.style.value).toMatchObject({ top: '228px', left: '300px' });

  anchor.remove();
  await anchored.update();
  await nextTick();
  expect(anchored.style.value).toMatchObject({ top: '228px', left: '300px' });
  scope.stop();
});
