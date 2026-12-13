import { defineComponent, h, type Component } from 'vue';

/** 同一个颜色只建一次组件：菜单每次打开都会重算选项，重复建组件会让子菜单整行重新挂载。 */
const laneDotIconCache = new Map<string, Component>();

/**
 * 子菜单里分组名前的色点，沿用分组标题的圆点样式。
 * 菜单项的图标槽只收组件，所以按颜色生成一个无状态组件。
 */
export function getLaneDotIcon(dotColor: string): Component {
  const cached = laneDotIconCache.get(dotColor);
  if (cached) return cached;
  const icon = defineComponent({
    name: 'BaseBoardLaneDotIcon',
    render() {
      return h('span', {
        class: 'base-board__lane-dot',
        style: { backgroundColor: dotColor },
        'aria-hidden': 'true',
      });
    },
  });
  laneDotIconCache.set(dotColor, icon);
  return icon;
}
