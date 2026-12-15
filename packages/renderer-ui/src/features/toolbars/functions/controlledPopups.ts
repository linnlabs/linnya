/**
 * 节点是否属于这个容器：在容器里，或在容器中某个已展开按钮（aria-expanded="true"）用 aria-controls 指向的浮层里。
 * 工具条的下拉菜单移到了 body（留在工具条里会被滚动容器裁切），宿主判断“点到了工具条外”“焦点离开了工具条”时，
 * 用它把正打开的菜单也算进来；按钮与菜单的关联本来就是无障碍规范要求写上的，不另设登记。
 */
export function containsWithControlledPopups(container: Element, node: Node): boolean {
  if (container.contains(node)) return true;
  // 转成数组后再遍历，避免消费包未开启 DOM.Iterable 时因直接迭代 NodeListOf 触发类型错误。
  for (const trigger of Array.from(container.querySelectorAll('[aria-expanded="true"][aria-controls]'))) {
    const id = trigger.getAttribute('aria-controls');
    if (id && container.ownerDocument.getElementById(id)?.contains(node)) return true;
  }
  return false;
}
