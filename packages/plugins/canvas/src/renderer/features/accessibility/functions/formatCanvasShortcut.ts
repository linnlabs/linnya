import { canvasText, type CanvasMessageKey } from '../../localization';
import {
  CANVAS_SHORTCUTS,
  type CanvasShortcutChord,
  type CanvasShortcutId,
  type CanvasShortcutKey,
  type CanvasShortcutModifier,
} from '../definitions/canvasShortcutCatalog';

/** 与 Host 其他界面同一判断方式；Windows 与 Linux 都按 Ctrl 体系显示。 */
export function canvasShortcutPlatformIsMac(): boolean {
  return /Mac|iPhone|iPad/u.test(navigator.platform);
}
function modifierText(modifier: CanvasShortcutModifier, mac: boolean): string {
  switch (modifier) {
    case 'mod':
      return mac ? '⌘' : 'Ctrl';
    case 'shift':
      return mac ? '⇧' : 'Shift';
    case 'alt':
      return mac ? '⌥' : 'Alt';
    case 'space':
      return canvasText('canvas.shortcuts.key.space');
  }
}
// 修饰键按各平台菜单的惯例排序：Mac 是 ⌥⇧⌘Z，Windows 是 Ctrl+Alt+Shift+Z；空格不和它们同时出现。
const ORDER: Readonly<Record<'mac' | 'other', readonly CanvasShortcutModifier[]>> = {
  mac: ['space', 'alt', 'shift', 'mod'],
  other: ['space', 'mod', 'alt', 'shift'],
};
const platform = (mac: string, other: string) => (isMac: boolean) => (isMac ? mac : other);
const message = (key: CanvasMessageKey) => () => canvasText(key);
const same = (text: string) => () => text;
/**
 * 主键怎么写在键帽上。表的键覆盖全部按键：快捷键表新增一个键而这里没写，类型检查就不过。
 * 手势按当前语言现取文案。
 */
const KEY_TEXT: Readonly<Record<CanvasShortcutKey, (mac: boolean) => string>> = {
  enter: platform('↩', 'Enter'),
  delete: platform('⌫', 'Delete'),
  escape: same('Esc'),
  tab: same('Tab'),
  click: message('canvas.shortcuts.key.click'),
  doubleClick: message('canvas.shortcuts.key.doubleClick'),
  drag: message('canvas.shortcuts.key.drag'),
  wheel: message('canvas.shortcuts.key.wheel'),
  emptyDrag: message('canvas.shortcuts.key.emptyDrag'),
  cornerDrag: message('canvas.shortcuts.key.cornerDrag'),
  arrows: message('canvas.shortcuts.key.arrows'),
  A: same('A'),
  C: same('C'),
  D: same('D'),
  F: same('F'),
  G: same('G'),
  K: same('K'),
  V: same('V'),
  X: same('X'),
  Z: same('Z'),
  '0': same('0'),
  '1': same('1'),
  '2': same('2'),
  '[': same('['),
  '+': same('+'),
  // 连字符在键帽上太短，按减号显示。
  '-': same('−'),
  '?': same('?'),
};
/** 一组按法拆成键帽：修饰键按平台顺序在前，主键在后。速查面板逐个画成键帽。 */
export function canvasShortcutCaps(
  chord: CanvasShortcutChord,
  mac = canvasShortcutPlatformIsMac()
): readonly string[] {
  const order = ORDER[mac ? 'mac' : 'other'];
  return [
    ...order
      .filter(modifier => chord.modifiers.includes(modifier))
      .map(modifier => modifierText(modifier, mac)),
    KEY_TEXT[chord.key](mac),
  ];
}
/** 菜单右侧与悬停提示里的写法：Mac 连写“⇧⌘Z”，Windows 用加号连“Ctrl+Shift+Z”。取这条快捷键的第一种按法。 */
export function formatCanvasShortcut(
  id: CanvasShortcutId,
  mac = canvasShortcutPlatformIsMac()
): string {
  return canvasShortcutCaps(CANVAS_SHORTCUTS[id][0], mac).join(mac ? '' : '+');
}
/** 带快捷键的悬停提示，例如“放大 (⌘+)”。 */
export function canvasShortcutTooltip(label: string, id: CanvasShortcutId): string {
  return `${label} (${formatCanvasShortcut(id)})`;
}
