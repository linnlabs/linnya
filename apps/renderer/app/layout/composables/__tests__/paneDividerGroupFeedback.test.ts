// @vitest-environment jsdom

import { afterEach, expect, it } from 'vitest';
import { createApp, h, type App } from 'vue';
import PaneDivider from '../../components/PaneDivider.vue';

const apps: App<Element>[] = [];
function mountDivider(interactive: boolean) {
  const container = document.createElement('div');
  document.body.append(container);
  const app = createApp({
    render: () =>
      h(PaneDivider, { side: 'left', interactionGroup: 'workspace-split', interactive, label: '调整宽度' }),
  });
  app.mount(container);
  apps.push(app);
  return { app, hitArea: container.querySelector<HTMLElement>('.pane-divider__resize-hit-area') };
}
const engaged = () => document.body.classList.contains('workspace-split-engaged');

afterEach(() => {
  for (const app of apps.splice(0)) app.unmount();
  document.body.replaceChildren();
});

it('指着或键盘聚焦可拖动的那一段时，整组分割线一起高亮；离开后恢复', () => {
  // Header 那一段不可交互，只跟着高亮；状态挂在 body 上两段才能同步。
  mountDivider(false);
  const { hitArea } = mountDivider(true);
  if (!hitArea) throw new Error('missing hit area');

  hitArea.dispatchEvent(new Event('pointerenter'));
  expect(engaged()).toBe(true);
  // 指针还在上面时失去焦点，不能把高亮撤掉。
  hitArea.dispatchEvent(new FocusEvent('blur'));
  expect(engaged()).toBe(true);
  hitArea.dispatchEvent(new Event('pointerleave'));
  expect(engaged()).toBe(false);
});

it('高亮着的时候分割线被卸载（右侧面板关闭），高亮不残留', () => {
  const { app, hitArea } = mountDivider(true);
  hitArea?.dispatchEvent(new Event('pointerenter'));
  expect(engaged()).toBe(true);
  app.unmount();
  apps.splice(apps.indexOf(app), 1);
  expect(engaged()).toBe(false);
});
