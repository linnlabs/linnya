/**
 * AnnotationKeys.js
 * 
 * 提供处理批注相关快捷键的函数。
 */

import { resolveAnnotationTarget } from '../functions/resolveAnnotationTarget';

/**
 * 处理创建批注的快捷键：选中了文字就批注这几个字，没有选中时批注光标所在的整段。
 * 按键组合（macOS: Cmd+Option+A, Win/Linux: Ctrl+Alt+M）已经由 KeyboardRegistry 匹配。
 * @returns {boolean} 总是接管这组按键
 */
export function handleAnnotationCreate({ event, editor }) {
  event.preventDefault();
  const target = resolveAnnotationTarget(editor.state);
  if (target) editor.emit('requestAnnotationCreate', target);
  return true;
}
