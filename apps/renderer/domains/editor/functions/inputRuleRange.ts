/**
 * 校验 Tiptap InputRule 传入的替换区间是否落在当前文档有效范围内。
 *
 * 原因：Tiptap 的 `inputRulesPlugin` 按 `from - (match[0].length - text.length)` 推算 `range.from`。
 * 当输入法整句上屏或脚本一次性插入多字符文本、且匹配到的语法片段短于本次插入文本时，
 * `range.from` 会大于 `range.to`（甚至超过 `doc.content.size`），直接 `tr.replaceWith` 会抛出
 * `RangeError: Position N out of range`，或在存在选区时误删原选区并吞掉新输入的前缀。
 */
export function isValidInputRuleRange(
  state: {
    readonly doc: { readonly content: { readonly size: number } }
    readonly selection: { readonly from: number; readonly to: number }
  },
  range: { readonly from: number; readonly to: number },
): boolean {
  if (range.from < 0 || range.to < range.from || range.to > state.doc.content.size) {
    return false
  }
  if (
    state.selection.from < state.selection.to &&
    range.to === state.selection.to &&
    range.from > state.selection.from
  ) {
    return false
  }
  return true
}
