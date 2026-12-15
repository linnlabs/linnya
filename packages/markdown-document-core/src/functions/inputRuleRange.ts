import { InputRule, type AnyExtension } from '@tiptap/core';

export interface InputRuleStateLike {
  readonly doc: { readonly content: { readonly size: number } };
  readonly selection: { readonly from: number; readonly to: number };
}

export interface InputRuleRangeLike {
  readonly from: number;
  readonly to: number;
}

/**
 * 校验 Tiptap InputRule 传入的替换区间是否落在当前文档有效范围内。
 *
 * 原因：Tiptap 的 `inputRulesPlugin` 按 `from - (match[0].length - text.length)` 推算 `range.from`。
 * 当输入法整句上屏或脚本一次性插入多字符文本、且匹配到的语法片段短于本次插入文本时，
 * `range.from` 会大于 `range.to`（甚至超过 `doc.content.size`），直接 `tr.replaceWith` 会抛出
 * `RangeError: Position N out of range`，或在存在选区时误删原选区并吞掉新输入的前缀。
 */
export function isValidInputRuleRange(
  state: InputRuleStateLike,
  range: InputRuleRangeLike,
): boolean {
  if (range.from < 0 || range.to < range.from || range.to > state.doc.content.size) {
    return false;
  }
  if (
    state.selection.from < state.selection.to &&
    range.to === state.selection.to &&
    range.from > state.selection.from
  ) {
    return false;
  }
  return true;
}

/**
 * 校验上游 Tiptap `markInputRule` 的匹配区间与正文范围是否真实落在当前文档里。
 *
 * 原因：上游 `markInputRule` 不校验 `range.from > range.to`，且默认被加样式的内文已经存在于
 * `state.doc` 的 `[range.from, selection.from]` 内（本次输入只是末尾的闭合标记）。
 * 整段插入以加粗/斜体/删除线/行内代码/高亮结尾的多字符文本时，内文尚未写入文档，
 * `markInputRule` 会用超出 `selection.from` 的偏移执行 `tr.delete`/`tr.addMark`，
 * 空段会抛 `RangeError`，光标后有文字时则会误删并破坏后续正文。
 */
export function isValidMarkInputRuleMatch(
  state: InputRuleStateLike,
  range: InputRuleRangeLike,
  match: RegExpMatchArray,
): boolean {
  if (!isValidInputRuleRange(state, range)) {
    return false;
  }
  const fullMatch = match[0];
  const captureGroup = match[match.length - 1];
  if (!fullMatch || !captureGroup) {
    return true;
  }
  const startSpaces = fullMatch.search(/\S/);
  if (startSpaces < 0) {
    return false;
  }
  const captureOffset = fullMatch.indexOf(captureGroup);
  if (captureOffset < startSpaces) {
    return false;
  }
  const textStart = range.from + captureOffset;
  const textEnd = textStart + captureGroup.length;
  return textEnd <= state.selection.from;
}

export function guardMarkInputRule(rule: InputRule): InputRule {
  return new InputRule({
    find: rule.find,
    undoable: rule.undoable,
    handler(props) {
      if (!isValidMarkInputRuleMatch(props.state, props.range, props.match)) {
        return null;
      }
      return rule.handler(props);
    },
  });
}

/**
 * 为上游 Tiptap Mark 扩展及其扩展集合（如 StarterKit）补上输入规则区间保护。
 * 先调用 `configure()` 拷贝独立实例，避免 `.extend()` 修改模块级单例的 `child` 引用。
 */
export function guardExtensionMarkInputRules(extension: AnyExtension): AnyExtension {
  if (extension.type === 'mark') {
    if (typeof extension.config.addInputRules !== 'function') {
      return extension;
    }
    return extension.configure().extend({
      addInputRules() {
        const rules = this.parent?.() ?? [];
        return rules.map(guardMarkInputRule);
      },
    });
  }
  if (extension.type === 'extension') {
    if (typeof extension.config.addExtensions !== 'function') {
      return extension;
    }
    return extension.configure().extend({
      addExtensions() {
        const children = this.parent?.() ?? [];
        return children.map(child => guardExtensionMarkInputRules(child));
      },
    });
  }
  return extension;
}
