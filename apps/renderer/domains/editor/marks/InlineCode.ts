/**
 * @file InlineCode.ts
 * @description 自定义行内 code Mark：
 * - 允许与外层合法的 Markdown 格式（link/bold/italic/strike）以及 `revisionMark` 共存
 * - 排斥自身重复（`code`）以及行内文字颜色/高亮（`textColor`/`textHighlight`）
 *
 * 根因说明（中文）：
 * - Tiptap/ProseMirror 默认的 `code` mark 为 `excludes: '_'`（排斥所有其它 marks）
 * - 行内代码在 CommonMark 中可以嵌套在链接、粗体、斜体、删除线内部，且修订标记必须能覆盖在代码上，
 *   因此显式列出排斥列表并与持久化 `workspaceMarkdownSchema` 保持一致。
 */

import { Mark } from '@tiptap/core'

export const InlineCodeMark = Mark.create({
  name: 'code',

  /**
   * 仅排斥自身重复以及颜色/高亮，放行链接、强调与修订标记，与持久化 schema 保持一致。
   */
  excludes: 'code textColor textHighlight',

  // 告诉 ProseMirror：这是 code mark（会影响输入规则/排版行为）
  code: true,

  inclusive: false,

  parseHTML() {
    return [{ tag: 'code' }]
  },

  renderHTML({ HTMLAttributes }) {
    return ['code', HTMLAttributes, 0]
  },
})

export default InlineCodeMark


