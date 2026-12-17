import type { AnyExtension, KeyboardShortcutCommand } from '@tiptap/core';
import {
  shouldBlockMarkdownTableCellBlockShortcut,
  type MarkdownTableCellBlockShortcutTarget,
} from '../functions/tableCellShortcutPolicy';

interface ShortcutGuardSpec {
  readonly target: MarkdownTableCellBlockShortcutTarget;
  readonly keys: readonly string[];
}

const shortcutGuardsByExtension: Readonly<Record<string, ShortcutGuardSpec>> = {
  heading: {
    target: 'heading',
    keys: ['Mod-Alt-1', 'Mod-Alt-2', 'Mod-Alt-3', 'Mod-Alt-4', 'Mod-Alt-5', 'Mod-Alt-6'],
  },
  bulletList: { target: 'bulletList', keys: ['Mod-Shift-8'] },
  orderedList: { target: 'orderedList', keys: ['Mod-Shift-7'] },
  taskList: { target: 'taskList', keys: ['Mod-Shift-9'] },
  blockquote: { target: 'blockquote', keys: ['Mod-Shift-b'] },
  codeBlock: { target: 'codeBlock', keys: ['Mod-Alt-c'] },
};

function shouldGuardShortcuts(extension: AnyExtension): ShortcutGuardSpec | null {
  if (extension.type !== 'node') return null;
  if (typeof extension.config.addKeyboardShortcuts !== 'function') return null;
  return shortcutGuardsByExtension[extension.name] ?? null;
}

/** 只包目标块级快捷键，代码块的 Enter/Backspace/方向键和列表的 Tab/Enter 等保持原样。 */
export function guardMarkdownTableCellKeyboardShortcuts(extension: AnyExtension): AnyExtension {
  const spec = shouldGuardShortcuts(extension);
  if (spec) {
    return extension.configure().extend({
      addKeyboardShortcuts() {
        const shortcuts = this.parent?.() ?? {};
        const guarded: Record<string, KeyboardShortcutCommand> = {};
        for (const [key, handler] of Object.entries(shortcuts)) {
          if (!spec.keys.includes(key)) {
            guarded[key] = handler;
            continue;
          }
          guarded[key] = props =>
            shouldBlockMarkdownTableCellBlockShortcut(props.editor.state, spec.target)
              ? true
              : handler(props);
        }
        return guarded;
      },
    });
  }
  if (extension.type === 'extension') {
    if (typeof extension.config.addExtensions !== 'function') return extension;
    return extension.configure().extend({
      addExtensions() {
        const children = this.parent?.() ?? [];
        return children.map(child => guardMarkdownTableCellKeyboardShortcuts(child));
      },
    });
  }
  return extension;
}
