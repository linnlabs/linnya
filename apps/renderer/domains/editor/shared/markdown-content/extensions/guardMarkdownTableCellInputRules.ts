import { InputRule, type AnyExtension } from '@tiptap/core';
import { isPortableMarkdownTableCellBlock } from '@linnya/markdown-document-core';
import { isInputRuleInMarkdownTableCell } from '../functions/tableCellLocations';

function isInlineNodeExtension(extension: AnyExtension): boolean {
  const config = extension.config;
  if ('inline' in config) {
    const inline = config.inline;
    if (typeof inline === 'boolean') return inline;
  }
  if ('group' in config) {
    const group = config.group;
    if (typeof group === 'string') return group.split(/\s+/).includes('inline');
  }
  return false;
}

function shouldGuardInputRules(extension: AnyExtension): boolean {
  if (extension.type !== 'node') return false;
  if (typeof extension.config.addInputRules !== 'function') return false;
  if (isPortableMarkdownTableCellBlock(extension.name)) return false;
  return !isInlineNodeExtension(extension);
}

export function guardMarkdownTableCellInputRule(rule: InputRule): InputRule {
  return new InputRule({
    find: rule.find,
    undoable: rule.undoable,
    handler(props) {
      if (isInputRuleInMarkdownTableCell(props.state)) return null;
      return rule.handler(props);
    },
  });
}

/** 只包会生成块级节点的输入规则；行内加粗、代码、链接和行内公式保持原样。 */
export function guardMarkdownTableCellInputRules(extension: AnyExtension): AnyExtension {
  if (shouldGuardInputRules(extension)) {
    return extension.configure().extend({
      addInputRules() {
        const rules = this.parent?.() ?? [];
        return rules.map(guardMarkdownTableCellInputRule);
      },
    });
  }
  if (extension.type === 'extension') {
    if (typeof extension.config.addExtensions !== 'function') return extension;
    return extension.configure().extend({
      addExtensions() {
        const children = this.parent?.() ?? [];
        return children.map(child => guardMarkdownTableCellInputRules(child));
      },
    });
  }
  return extension;
}
