// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import {
  CANVAS_SHORTCUTS,
  CANVAS_SHORTCUT_SECTIONS,
  type CanvasShortcutChord,
  type CanvasShortcutId,
} from '../definitions/canvasShortcutCatalog';
import type { CanvasShortcut } from '../definitions/canvasKeyboard';
import { canvasShortcutCaps, formatCanvasShortcut } from '../functions/formatCanvasShortcut';
import {
  readCanvasPageShortcut,
  readCanvasShortcut,
  type CanvasPageShortcut,
} from '../functions/readCanvasShortcut';

/** 每条键盘快捷键按下后应当触发什么：画布表面命令，或页面打开的面板。 */
type Outcome =
  | { readonly surface: CanvasShortcut; readonly editing?: boolean; readonly tree?: boolean }
  | { readonly page: CanvasPageShortcut }
  /** 同一行里的鼠标按法（如双击编辑），不经键盘处理器。 */
  | { readonly mouse: true };
const KEYBOARD: readonly (readonly [CanvasShortcutId, readonly Outcome[]])[] = [
  ['fit', [{ surface: 'fit' }]],
  ['fitSelection', [{ surface: 'fit-selection' }]],
  ['actual', [{ surface: 'actual' }]],
  ['zoomIn', [{ surface: 'zoom-in' }]],
  ['zoomOut', [{ surface: 'zoom-out' }]],
  ['back', [{ surface: 'viewport-back' }]],
  ['selectAll', [{ surface: 'all' }]],
  ['readingOrder', [{ surface: 'navigate' }, { surface: 'navigate' }]],
  ['direction', [{ surface: 'navigate' }]],
  ['edit', [{ surface: 'edit' }, { mouse: true }]],
  [
    'finishEditing',
    [
      { surface: 'escape', editing: true },
      { surface: 'escape', editing: true },
    ],
  ],
  ['delete', [{ surface: 'delete' }]],
  ['undo', [{ surface: 'undo' }]],
  ['redo', [{ surface: 'redo' }]],
  ['duplicate', [{ surface: 'duplicate' }]],
  ['section', [{ surface: 'group' }]],
  ['nudge', [{ surface: 'left' }, { surface: 'left' }]],
  [
    'tree',
    [
      { surface: 'tree-child', tree: true },
      { surface: 'tree-sibling', tree: true },
    ],
  ],
  ['search', [{ page: 'search' }]],
  ['converse', [{ page: 'converse' }]],
  ['shortcuts', [{ page: 'shortcuts' }]],
];
/** 不经键盘处理器的条目：剪贴板走浏览器原生事件，其余是鼠标手势或带键的拖动。 */
const NOT_KEYBOARD: readonly CanvasShortcutId[] = [
  'copy',
  'cut',
  'paste',
  'pan',
  'zoomWheel',
  'additive',
  'marquee',
  'marqueeInside',
  'dragCopy',
  'keepRatio',
];
const KEY_VALUES: Readonly<Record<string, readonly string[]>> = {
  enter: ['Enter'],
  // Mac 键盘的删除键是 Backspace，Windows 上两个键都删。
  delete: ['Backspace', 'Delete'],
  escape: ['Escape'],
  tab: ['Tab'],
  arrows: ['ArrowLeft'],
};
function events(chord: CanvasShortcutChord, mac: boolean): readonly KeyboardEvent[] {
  const mod = chord.modifiers.includes('mod');
  const keys = KEY_VALUES[chord.key] ?? [chord.key];
  return keys.map(
    key =>
      new KeyboardEvent('keydown', {
        key,
        metaKey: mod && mac,
        ctrlKey: mod && !mac,
        // “?”本身要按 Shift 才打得出来。
        shiftKey: chord.modifiers.includes('shift') || key === '?',
        altKey: chord.modifiers.includes('alt'),
      })
  );
}

describe('快捷键表与实际键位一致', () => {
  it('速查面板列出的每个键盘组合，在 Mac 和 Windows 上都真的触发对应命令', () => {
    for (const mac of [true, false])
      for (const [id, outcomes] of KEYBOARD) {
        const chords: readonly CanvasShortcutChord[] = CANVAS_SHORTCUTS[id];
        expect(chords.length, id).toBe(outcomes.length);
        chords.forEach((chord, index) => {
          const outcome = outcomes[index];
          if (!outcome) throw new Error(`missing outcome ${id}`);
          if ('mouse' in outcome) return;
          for (const event of events(chord, mac)) {
            if ('page' in outcome)
              expect(readCanvasPageShortcut(event, false), `${id} ${event.key}`).toBe(outcome.page);
            else
              expect(
                readCanvasShortcut(event, outcome.editing ?? false, outcome.tree ?? false),
                `${id} ${event.key} mac=${mac}`
              ).toBe(outcome.surface);
          }
        });
      }
  });
  it('每条快捷键都要么有键位核对、要么明说不是键盘操作，并且恰好出现在面板的一行里', () => {
    const ids = Object.keys(CANVAS_SHORTCUTS);
    expect(new Set([...KEYBOARD.map(([id]) => id), ...NOT_KEYBOARD])).toEqual(new Set(ids));
    const listed = CANVAS_SHORTCUT_SECTIONS.flatMap(section =>
      section.rows.flatMap(row => row.ids)
    );
    expect([...listed].sort()).toEqual([...ids].sort());
  });
});

describe('按平台格式化', () => {
  it('Mac 用符号连写并按 ⌥⇧⌘ 排序，Windows 用英文名加号连接并按 Ctrl+Alt+Shift 排序', () => {
    expect(formatCanvasShortcut('redo', true)).toBe('⇧⌘Z');
    expect(formatCanvasShortcut('redo', false)).toBe('Ctrl+Shift+Z');
    expect(formatCanvasShortcut('zoomOut', true)).toBe('⌘−');
    expect(formatCanvasShortcut('delete', true)).toBe('⌫');
    expect(formatCanvasShortcut('delete', false)).toBe('Delete');
    expect(formatCanvasShortcut('edit', false)).toBe('Enter');
    expect(canvasShortcutCaps(CANVAS_SHORTCUTS.dragCopy[0], true)).toEqual(['⌥', '拖动']);
    expect(canvasShortcutCaps(CANVAS_SHORTCUTS.pan[0], false)).toEqual(['空格', '拖动']);
  });
});

describe('“?”打开速查面板', () => {
  it('正在写字或焦点在输入框里时，“?”是正文；焦点在工具栏按钮上仍能打开', () => {
    const press = (target: HTMLElement, editing = false) => {
      let result: CanvasPageShortcut | null = null;
      target.addEventListener(
        'keydown',
        event => (result = readCanvasPageShortcut(event, editing))
      );
      target.dispatchEvent(new KeyboardEvent('keydown', { key: '?', shiftKey: true }));
      return result;
    };
    const input = document.createElement('input'),
      button = document.createElement('button'),
      editor = document.createElement('div');
    editor.setAttribute('contenteditable', 'true');
    expect(press(input)).toBeNull();
    expect(press(editor)).toBeNull();
    expect(press(button, true)).toBeNull();
    expect(press(button)).toBe('shortcuts');
    expect(
      readCanvasPageShortcut(new KeyboardEvent('keydown', { key: '?', isComposing: true }), false)
    ).toBeNull();
  });
});
