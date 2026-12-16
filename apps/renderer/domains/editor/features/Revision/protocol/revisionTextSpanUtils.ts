import type { RevisionLinkAttrs, TextSpan } from './revisionTextSpanTypes'

/**
 * @file revisionTextSpanUtils.ts
 * @description Revision 协议层的 TextSpan 通用工具。
 */

/**
 * 将 spans 扁平化为纯文本
 */
export function flattenSpansToText(spans: TextSpan[]): string {
  return spans.map((span) => span.text).join('')
}

/** 从 link mark 的属性读出协议字段；缺省值与正式 schema 一致（href=''、title=null）。 */
export function readLinkAttrs(
  attrs: { readonly href?: unknown; readonly title?: unknown } | null | undefined
): RevisionLinkAttrs {
  return {
    href: typeof attrs?.href === 'string' ? attrs.href : '',
    title: typeof attrs?.title === 'string' ? attrs.title : null,
  }
}

/** 链接语义相等：同一 href/title 才算同一格式，缺省 title 与 null 视为相同。 */
export function linksEqual(
  left: RevisionLinkAttrs | undefined,
  right: RevisionLinkAttrs | undefined
): boolean {
  if (!left || !right) return !left && !right
  return left.href === right.href && (left.title ?? null) === (right.title ?? null)
}
