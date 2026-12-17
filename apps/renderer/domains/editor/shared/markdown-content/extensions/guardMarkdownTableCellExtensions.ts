import type { Extensions } from '@tiptap/core';
import { guardMarkdownTableCellInputRules } from './guardMarkdownTableCellInputRules';
import { guardMarkdownTableCellKeyboardShortcuts } from './guardMarkdownTableCellShortcuts';

export function guardMarkdownTableCellExtensions(extensions: Extensions): Extensions {
  return extensions.map(extension =>
    guardMarkdownTableCellKeyboardShortcuts(guardMarkdownTableCellInputRules(extension)),
  );
}
