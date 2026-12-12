/**
 * 中间截断的 DOM 结构，Vue 组件与 DOM 构建函数共用这一份类名和属性名。
 * 都是包内私有实现，调用方只给外层元素定字体与颜色，不覆盖这里的选择器。
 */
export const MIDDLE_TRUNCATE_CLASSES = {
  root: 'linnya-ui-middle-truncate',
  text: 'linnya-ui-middle-truncate__text',
} as const;

/** 根节点上存放两段显示文字的属性；样式用 attr() 读出来画在伪元素里。 */
export const MIDDLE_TRUNCATE_ATTRIBUTES = {
  head: 'data-head',
  tail: 'data-tail',
} as const;
