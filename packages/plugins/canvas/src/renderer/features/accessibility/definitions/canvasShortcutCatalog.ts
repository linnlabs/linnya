import type { CanvasMessageKey } from '../../localization';

/** 和主键或手势一起按住的键；空格只在“按住空格拖动”平移时用。 */
export type CanvasShortcutModifier = 'mod' | 'shift' | 'alt' | 'space';
/** 有平台差异的具名键（Mac 用符号，Windows 用英文名）。 */
export type CanvasShortcutNamedKey = 'enter' | 'delete' | 'escape' | 'tab';
/** 不是按键的操作，显示成文案。 */
export type CanvasShortcutGesture =
  | 'click'
  | 'doubleClick'
  | 'drag'
  | 'wheel'
  | 'emptyDrag'
  | 'cornerDrag'
  | 'arrows';
/** 字符键原样显示；列成有限集合，新增快捷键时格式化表必须跟着补，漏了类型检查不过。 */
export type CanvasShortcutCharacter =
  | 'A'
  | 'C'
  | 'D'
  | 'F'
  | 'G'
  | 'K'
  | 'V'
  | 'X'
  | 'Z'
  | '0'
  | '1'
  | '2'
  | '['
  | '+'
  | '-'
  | '?';
export type CanvasShortcutKey =
  | CanvasShortcutNamedKey
  | CanvasShortcutGesture
  | CanvasShortcutCharacter;
export interface CanvasShortcutChord {
  readonly key: CanvasShortcutKey;
  readonly modifiers: readonly CanvasShortcutModifier[];
}
const keys = (
  key: CanvasShortcutKey,
  ...modifiers: CanvasShortcutModifier[]
): CanvasShortcutChord => ({
  key,
  modifiers,
});

/**
 * 画布快捷键的唯一出处：速查面板、菜单右侧的提示和按钮悬停提示都从这里取，
 * 再按平台格式化，不在各处手写“⌘1”。每组的第一个是菜单里显示的那一个。
 * 键位的实际处理在 canvasKeyboardBindings / readCanvasShortcut 与页面键盘入口；
 * 两边是否一致由业务测试逐条按下这里列的键来核对。
 */
export const CANVAS_SHORTCUTS = {
  fit: [keys('1', 'mod')],
  fitSelection: [keys('2', 'mod')],
  actual: [keys('0', 'mod')],
  zoomIn: [keys('+', 'mod')],
  zoomOut: [keys('-', 'mod')],
  back: [keys('[', 'mod')],
  pan: [keys('drag', 'space'), keys('wheel')],
  zoomWheel: [keys('wheel', 'mod')],
  selectAll: [keys('A', 'mod')],
  additive: [keys('click', 'shift')],
  marquee: [keys('emptyDrag')],
  marqueeInside: [keys('emptyDrag', 'mod')],
  readingOrder: [keys('tab'), keys('tab', 'shift')],
  direction: [keys('arrows', 'mod')],
  edit: [keys('enter'), keys('doubleClick')],
  finishEditing: [keys('escape'), keys('enter', 'mod')],
  delete: [keys('delete')],
  undo: [keys('Z', 'mod')],
  redo: [keys('Z', 'shift', 'mod')],
  copy: [keys('C', 'mod')],
  cut: [keys('X', 'mod')],
  paste: [keys('V', 'mod')],
  duplicate: [keys('D', 'mod')],
  dragCopy: [keys('drag', 'alt')],
  nudge: [keys('arrows'), keys('arrows', 'shift')],
  keepRatio: [keys('cornerDrag', 'shift')],
  section: [keys('G', 'mod')],
  search: [keys('F', 'mod')],
  converse: [keys('K', 'mod')],
  tree: [keys('tab'), keys('enter')],
  shortcuts: [keys('?')],
} as const satisfies Readonly<Record<string, readonly CanvasShortcutChord[]>>;
export type CanvasShortcutId = keyof typeof CANVAS_SHORTCUTS;

export interface CanvasShortcutRow {
  readonly label: CanvasMessageKey;
  /** 一行可以合并几条相关快捷键（如撤销 / 重做），按顺序列出它们的按法。 */
  readonly ids: readonly CanvasShortcutId[];
}
export interface CanvasShortcutSection {
  readonly title: CanvasMessageKey;
  readonly rows: readonly CanvasShortcutRow[];
}
export const CANVAS_SHORTCUT_SECTIONS: readonly CanvasShortcutSection[] = [
  {
    title: 'canvas.shortcuts.section.view',
    rows: [
      { label: 'canvas.zoom.fit', ids: ['fit'] },
      { label: 'canvas.zoom.fitSelection', ids: ['fitSelection'] },
      { label: 'canvas.shortcuts.actual', ids: ['actual'] },
      { label: 'canvas.shortcuts.zoomInOut', ids: ['zoomIn', 'zoomOut'] },
      { label: 'canvas.zoom.back', ids: ['back'] },
      { label: 'canvas.shortcuts.pan', ids: ['pan'] },
      { label: 'canvas.shortcuts.zoomWheel', ids: ['zoomWheel'] },
    ],
  },
  {
    title: 'canvas.shortcuts.section.select',
    rows: [
      { label: 'canvas.menu.selectAll', ids: ['selectAll'] },
      { label: 'canvas.shortcuts.additive', ids: ['additive'] },
      { label: 'canvas.shortcuts.marquee', ids: ['marquee'] },
      { label: 'canvas.shortcuts.marqueeInside', ids: ['marqueeInside'] },
      { label: 'canvas.shortcuts.readingOrder', ids: ['readingOrder'] },
      { label: 'canvas.shortcuts.direction', ids: ['direction'] },
    ],
  },
  {
    title: 'canvas.shortcuts.section.edit',
    rows: [
      { label: 'canvas.selection.edit', ids: ['edit'] },
      { label: 'canvas.shortcuts.finishEditing', ids: ['finishEditing'] },
      { label: 'canvas.menu.delete', ids: ['delete'] },
      { label: 'canvas.shortcuts.undoRedo', ids: ['undo', 'redo'] },
      { label: 'canvas.shortcuts.clipboard', ids: ['copy', 'cut', 'paste'] },
      { label: 'canvas.selection.duplicate', ids: ['duplicate'] },
      { label: 'canvas.shortcuts.dragCopy', ids: ['dragCopy'] },
      { label: 'canvas.shortcuts.nudge', ids: ['nudge'] },
      { label: 'canvas.shortcuts.keepRatio', ids: ['keepRatio'] },
      { label: 'canvas.menu.section', ids: ['section'] },
    ],
  },
  {
    title: 'canvas.shortcuts.section.other',
    rows: [
      { label: 'canvas.command.search', ids: ['search'] },
      { label: 'canvas.selection.converse', ids: ['converse'] },
      { label: 'canvas.shortcuts.tree', ids: ['tree'] },
      { label: 'canvas.shortcuts.open', ids: ['shortcuts'] },
    ],
  },
];
