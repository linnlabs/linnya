import { MIDDLE_TRUNCATE_ATTRIBUTES, MIDDLE_TRUNCATE_CLASSES } from '../definitions/middleTruncateClassNames';
import { splitMiddleTruncateText } from './splitMiddleTruncateText';

/**
 * 给不用 Vue 渲染的调用方（编辑器节点视图、画布卡片等手写 DOM）用：把 target 的内容换成中间截断的名称。
 * 结构与 MiddleTruncateText 组件一致；target 里只有一个文字节点，textContent 与 innerText 都等于完整名称。
 */
export function renderMiddleTruncateText(target: HTMLElement, text: string): void {
  const { head, tail } = splitMiddleTruncateText(text);
  const document = target.ownerDocument;
  const root = document.createElement('span');
  root.className = MIDDLE_TRUNCATE_CLASSES.root;
  root.setAttribute(MIDDLE_TRUNCATE_ATTRIBUTES.head, head);
  root.setAttribute(MIDDLE_TRUNCATE_ATTRIBUTES.tail, tail);
  const textElement = document.createElement('span');
  textElement.className = MIDDLE_TRUNCATE_CLASSES.text;
  textElement.textContent = text;
  root.append(textElement);
  target.replaceChildren(root);
}

/**
 * element 里中间截断的名称此刻是否真的被截短；用来决定是否给出完整名称的提示。
 * 显示用的两段在伪元素里量不到，改量叠在上面的完整原文：它比根节点宽，说明放不下。
 */
export function isMiddleTruncateTextTruncated(element: Element): boolean {
  const text = element.querySelector(`.${MIDDLE_TRUNCATE_CLASSES.text}`);
  return text instanceof HTMLElement && text.scrollWidth > text.clientWidth;
}
