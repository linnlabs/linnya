import { usage } from './parseProbeArgs.mjs';

const modifierKeys = {
  Alt: { mask: 1, code: 'AltLeft', virtual: 18 },
  Control: { mask: 2, code: 'ControlLeft', virtual: 17 },
  Meta: { mask: 4, code: 'MetaLeft', virtual: 91 },
  Shift: { mask: 8, code: 'ShiftLeft', virtual: 16 },
};
const special = {
  Enter: 13, Escape: 27, Tab: 9, Backspace: 8, Delete: 46, ArrowLeft: 37, ArrowUp: 38,
  ArrowRight: 39, ArrowDown: 40, Home: 36, End: 35, PageUp: 33, PageDown: 34, Space: 32,
  // 菜单键与 F1–F12：键盘打开右键菜单（Shift+F10 / 菜单键）、改名（F2）等验收要用。
  ContextMenu: 93,
  ...Object.fromEntries(Array.from({ length: 12 }, (_, index) => [`F${index + 1}`, 112 + index])),
};
// 美式键盘布局下标点所在的物理键，以及是否要按住 Shift 才打得出（如 ? 是 Shift+/）。
const punctuation = {
  '-': ['Minus', 189, false], _: ['Minus', 189, true], '=': ['Equal', 187, false], '+': ['Equal', 187, true],
  '[': ['BracketLeft', 219, false], '{': ['BracketLeft', 219, true], ']': ['BracketRight', 221, false],
  '}': ['BracketRight', 221, true], ';': ['Semicolon', 186, false], ':': ['Semicolon', 186, true],
  "'": ['Quote', 222, false], '"': ['Quote', 222, true], ',': ['Comma', 188, false], '<': ['Comma', 188, true],
  '.': ['Period', 190, false], '>': ['Period', 190, true], '/': ['Slash', 191, false], '?': ['Slash', 191, true],
  '`': ['Backquote', 192, false], '~': ['Backquote', 192, true], '\\': ['Backslash', 220, false],
  '|': ['Backslash', 220, true],
};
const macEditingCommands = { A: 'selectAll', C: 'copy', X: 'cut', V: 'paste', Z: 'undo' };

function macEditingCommand(key, modifiers) {
  if (process.platform !== 'darwin') return undefined;
  const mask = modifiers.reduce((combined, modifier) => combined | modifier.mask, 0);
  if (mask === modifierKeys.Meta.mask) return macEditingCommands[key];
  if (mask === (modifierKeys.Meta.mask | modifierKeys.Shift.mask) && key === 'Z') return 'redo';
}

/** 拖动时按住的修饰键，如 `Alt` 或 `Alt+Shift`；返回按下顺序的修饰键。 */
export function resolveModifierKeys(input) {
  const parts = input.split('+');
  if (new Set(parts).size !== parts.length) usage('重复的修饰键');
  return parts.map(part => {
    if (!Object.hasOwn(modifierKeys, part)) usage(`未知修饰键 ${part}`);
    return { key: part, ...modifierKeys[part] };
  });
}

export function resolveKeySequence(input) {
  // 加号键本身写在末尾：`+`、`Meta++`。
  const plusKey = input === '+' || input.endsWith('++');
  const parts = (plusKey ? input.slice(0, -1) : input).split('+');
  const key = plusKey ? (parts.pop(), '+') : parts.pop();
  const modifiers = parts.map(part => {
    if (!Object.hasOwn(modifierKeys, part)) usage(`未知修饰键 ${part}`);
    return { key: part, ...modifierKeys[part] };
  });
  if (new Set(parts).size !== parts.length) usage('重复的修饰键');
  if (Object.hasOwn(special, key)) {
    return { modifiers, key: key === 'Space' ? ' ' : key, code: key, virtual: special[key], text: key === 'Enter' ? '\r' : key === 'Space' ? ' ' : undefined };
  }
  if (Object.hasOwn(punctuation, key)) {
    const [code, virtual, shifted] = punctuation[key];
    // 要 Shift 的标点自动补按 Shift，页面收到的 shiftKey 与真实键盘一致。
    const withShift = shifted && !parts.includes('Shift') ? [...modifiers, { key: 'Shift', ...modifierKeys.Shift }] : modifiers;
    return { modifiers: withShift, key, code, virtual, text: key };
  }
  if (!/^[A-Za-z0-9]$/.test(key)) usage(`未知按键 ${key}`);
  const upper = key.toUpperCase();
  const text = parts.includes('Shift') ? upper : key.toLowerCase();
  return {
    modifiers, key: text, code: /^[0-9]$/.test(key) ? `Digit${key}` : `Key${upper}`,
    virtual: upper.charCodeAt(0), text, editingCommand: macEditingCommand(upper, modifiers),
  };
}
