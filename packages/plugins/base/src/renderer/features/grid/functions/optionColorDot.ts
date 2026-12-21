import type { BaseColumnOption } from '@plugin/base/shared';
import { h, type FunctionalComponent } from 'vue';
import { resolveOptionColorTokens } from './cellValueParsing';

const dots = new Map<string, FunctionalComponent>();

/** 菜单选项前的标签颜色圆点，外层占菜单的图标位，文字与带图标的项对齐。同色共用一个组件：每次重建会让菜单在勾选后重挂图标。 */
export function optionColorDot(color: BaseColumnOption['color']): FunctionalComponent {
  const { dot } = resolveOptionColorTokens(color);
  const existing = dots.get(dot);
  if (existing) return existing;
  const component: FunctionalComponent = () =>
    h('span', { 'aria-hidden': 'true' }, [
      h('span', { class: 'base-grid__menu-option-dot', style: { backgroundColor: dot } }),
    ]);
  dots.set(dot, component);
  return component;
}
