/**
 * @file ConversationMarkdownRenderer.ts
 * @description 会话侧“上游解析器 + 自研渲染层”的 Markdown 渲染组件
 *
 * 设计目标：
 * - 解析只用上游 npm 包 `stream-markdown-parser` 的公开接口（解析输出 AST），不在仓内修补它的输出
 * - 渲染层完全由我们掌控：默认用原生 HTML 标签输出，不要求为每个节点写独立 Vue 组件
 * - 只对“必须自定义”的节点使用自研组件（目前：code_block / math_* / reference）
 *
 * 备注：
 * - 这里用 render function，而不是在 template 里直接访问 union 字段，避免类型收敛困难。
 * - 严禁 any 类型断言：通过 ParsedNode 的 discriminated union 做严格分支。
 */

import {
  defineAsyncComponent,
  defineComponent,
  h,
  computed,
  inject,
  nextTick,
  shallowRef,
  watch,
  onBeforeUnmount,
  type PropType,
} from 'vue'
import type { ConversationCitationDependencySnapshot } from '@app/schemas'
import {
  isUnsafeHtmlUrl,
  parseMarkdownToStructure,
  type CodeBlockNode,
  type MathBlockNode,
  type MathInlineNode,
  type ParsedNode,
  type ReferenceNode,
} from 'stream-markdown-parser'

import ConversationCodeBlockNode from '../markstream/ConversationCodeBlockNode.vue'
import ConversationReferenceNode from '../markstream/ConversationReferenceNode.vue'
import ConversationCitationNode from '../citation/ConversationCitationNode.vue'
// 注意：目录内同时存在同名 .ts/.vue 时，无后缀 import 可能命中旧实现；这里显式指向 .vue。
// 公式节点按需异步加载，避免普通对话首屏拉入 KaTeX/mhchem 与样式。
const ConversationMathInlineNode = defineAsyncComponent(() => import('./ConversationMathInlineNode.vue'))
const ConversationMathBlockNode = defineAsyncComponent(() => import('./ConversationMathBlockNode.vue'))
import ConversationMarkdownBlock, {
  type ConversationMarkdownRenderContext,
  type ConversationMarkdownVNodeChild,
} from './ConversationMarkdownBlock'
import StreamingText from './StreamingText'
import { useStreamingRevealContent } from './useStreamingRevealContent'
import { createMarkdownParseDebug } from './markdownParseDebug'
import { createMarkdownParseScheduler, type MarkdownParseInput } from './createMarkdownParseScheduler'
import { reconcileStreamingMarkdownNodes } from './reconcileStreamingMarkdownNodes'
import { createConversationMarkdown } from './createConversationMarkdown'
import { parseMarkdownWithBlockFallback } from './parseMarkdownWithBlockFallback'
import ConversationResourceLinkNode from '../../../../features/resource-link/ui/ConversationResourceLinkNode.vue'
import { isMarkdownFileLocatorCandidate } from '../../../../features/resource-link/functions/normalizeMarkdownFileLocatorHref'
import { openExternalUrl } from '@/shared/utils/openExternalUrl'
import type { ConversationMarkdownImage } from '../../../../definitions/conversationMarkdownResources'
import ConversationFileImageNode from '../../../../features/resource-link/ui/ConversationFileImageNode.vue'
import {
  findStandaloneLineImages,
  projectMarkdownImage,
  readMarkdownImageNode,
  readMarkdownImageText,
} from '../../../../functions/projectMarkdownImage'
import { CONVERSATION_RENDER_SCHEDULING_PORT_KEY } from '../../../../definitions/conversationRenderScheduling'

type RecordLike = Record<string, unknown>

function isRecordLike(value: unknown): value is RecordLike {
  return typeof value === 'object' && value !== null
}

/**
 * 子节点只按 `type` 认：渲染各分支自己检查要读的字段，从不读子节点的 `raw`。
 * 不能再要求 `raw`：上游在流式中给“网址还没写完的链接”产出的节点没有 `raw`（与它声明的类型不符），
 * 按 `raw` 过滤会让链接文字在打字过程中整段消失。
 */
function isParsedNodeLike(value: unknown): value is ParsedNode {
  return isRecordLike(value) && typeof value.type === 'string'
}

function getChildren(value: unknown): ParsedNode[] {
  if (!Array.isArray(value)) return []
  return value.filter(isParsedNodeLike).flatMap(splitSoftbreaks)
}

/**
 * 对话里单个回车就要换行：上游把单换行（softbreak）并进相邻文字节点的 `\n`，这里拆回“文字、硬换行、文字”。
 *
 * 为什么不在解析时改：给上游传 `preTransformTokens` 把 softbreak 改成 hardbreak 会关掉它的流式增量解析，
 * 5 万字时每次解析从约 1.6ms 变成约 13ms。拆成和原来解析结果相同的节点序列，渲染出的 DOM、
 * 流式淡入组件的位置、链接标题等读文字的地方都与原来一致。
 * 估高（contentHeightEstimator）直接按文字里的 `\n` 计行，不需要这一步。
 */
function splitSoftbreaks(node: ParsedNode): ParsedNode[] {
  const content = node.type === 'text' ? node.content : undefined
  if (typeof content !== 'string' || !content.includes('\n')) return [node]
  return content.split('\n').flatMap((line, index): ParsedNode[] => [
    ...(index > 0 ? [{ type: 'hardbreak', raw: '\n' } satisfies ParsedNode] : []),
    ...(line ? [{ type: 'text', content: line, raw: line } satisfies ParsedNode] : []),
  ])
}

function readPlainText(nodes: ParsedNode[]): string {
  return nodes.map((node) => {
    if (node.type === 'image') return readMarkdownImageText(node)
    if (node.type === 'text' && hasStringProp(node, 'content')) {
      return String((node as RecordLike).content)
    }
    if (node.type === 'inline_code' && hasStringProp(node, 'code')) {
      return String((node as RecordLike).code)
    }
    return readPlainText(getChildren((node as RecordLike).children))
  }).join('')
}

function readImage(node: ParsedNode): ConversationMarkdownImage {
  return {
    src: hasStringProp(node, 'src') ? String((node as RecordLike).src) : '',
    alt: hasStringProp(node, 'alt') ? String((node as RecordLike).alt) : '',
  }
}

/** 整段只有图片时返回它们；夹着文字就返回 null，图片留在文字中间。 */
function readImagesOnly(nodes: ParsedNode[]): ConversationMarkdownImage[] | null {
  const content = nodes.filter(node => node.type !== 'hardbreak' && !(node.type === 'text' && readPlainText([node]).trim() === ''))
  return content.length > 0 && content.every(node => node.type === 'image') ? content.map(readImage) : null
}

/** 正文里的网页链接；图片换成的链接也用它，点开方式才一致。 */
function webLinkProps(href: string) {
  return {
    href,
    target: '_blank',
    rel: 'noreferrer noopener',
    class: 'md-link',
    // 主窗口不放行新窗口，网页交给系统浏览器；页内锚点等其他地址保持默认行为。
    onClick: (event: MouseEvent) => {
      if (!/^https?:/i.test(href)) return
      event.preventDefault()
      void openExternalUrl(href)
    },
  }
}

function hasStringProp(node: ParsedNode, key: string): boolean {
  if (!isRecordLike(node)) return false
  return typeof (node as RecordLike)[key] === 'string'
}

function hasNumberProp(node: ParsedNode, key: string): boolean {
  if (!isRecordLike(node)) return false
  return typeof (node as RecordLike)[key] === 'number' && Number.isFinite((node as RecordLike)[key] as number)
}

function hasBooleanProp(node: ParsedNode, key: string): boolean {
  if (!isRecordLike(node)) return false
  return typeof (node as RecordLike)[key] === 'boolean'
}

const REF_CHARSET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'
const REF_LEN = 6
// 支持两种引用：
// - [#XXXXXX]：编辑器段落引用
// - [@XXXXXX]：知识库稳定短引用
/**
 * 引用解析规则（会话渲染层）
 *
 * 支持：
 * - 编辑器段落引用：[#XXXXXX]
 * - 知识库引用：[@XXXXXX]
 * - ✅ 兼容“聚合引用”（模型偶发输出）：[@AAAAAA; @BBBBBB] / [@AAAAAA, @BBBBBB]
 *
 * 说明：
 * - “聚合引用”仍然是若干个稳定短 ref 的集合；渲染时会拆成多个 ConversationCitationNode。
 * - 分隔符仅支持 `;` / `,`，并允许两侧空格。
 */
const REFERENCE_TEXT_RE = new RegExp(
  /**
   * vNext 扩展（跨文档引用）：
   * - 允许模型输出：[#aZ3kP9@<documentId>] 或 [#aZ3kP9@<documentType>:<documentId>]
   * - 说明：这里只负责“识别并切分出引用 token”，具体解析/跳转由 ConversationReferenceNode 负责。
   *
   * 注意：
   * - documentId 不做格式假设（uuid / 自定义 id 都可），但禁止空白与 `]`；
   * - 仍保持对 legacy `[#aZ3kP9]` 的兼容。
   */
  `\\[#([${REF_CHARSET}]{${REF_LEN}})(?:@([^\\]\\s]+))?\\]|\\[@[${REF_CHARSET}]{${REF_LEN}}(?:\\s*[;,]\\s*@[${REF_CHARSET}]{${REF_LEN}})*\\]`,
  'g'
)
const KB_REF_TOKEN_RE = new RegExp(`@([${REF_CHARSET}]{${REF_LEN}})`, 'g')
const INLINE_CODE_REF_RE = new RegExp(`^\\[#([${REF_CHARSET}]{${REF_LEN}})(?:@([^\\]\\s]+))?\\]$`)

function getOrAssignCitationDisplayIndex(ctx: ConversationMarkdownRenderContext, key: string): number {
  const existing = ctx.citationDisplayState.map.get(key)
  if (typeof existing === 'number') return existing
  const next = ctx.citationDisplayState.next
  ctx.citationDisplayState.map.set(key, next)
  ctx.citationDisplayState.next = next + 1
  return next
}

function normalizeCustomAttrs(attrs: unknown): Record<string, string | boolean> | undefined {
  if (!attrs) return undefined
  const result: Record<string, string | boolean> = Object.create(null) as Record<string, string | boolean>

  const setAttr = (name: unknown, value: unknown) => {
    const key = String(name ?? '').trim()
    if (!key) return
    if (value === '' || value === true) {
      result[key] = true
      return
    }
    if (value == null) return
    result[key] = String(value)
  }

  if (Array.isArray(attrs)) {
    for (const entry of attrs) {
      if (Array.isArray(entry)) {
        setAttr(entry[0], entry[1])
      }
      else if (isRecordLike(entry) && 'name' in entry) {
        const rec = entry as RecordLike
        setAttr(rec.name, rec.value)
      }
    }
  }
  else if (isRecordLike(attrs)) {
    for (const [key, value] of Object.entries(attrs)) {
      setAttr(key, value)
    }
  }

  return Object.keys(result).length ? result : undefined
}

function mergeClassValue(existing: unknown, extra: string): string {
  const base = typeof existing === 'string' ? existing.trim() : ''
  return base ? `${base} ${extra}` : extra
}

function renderNode(
  node: ParsedNode,
  ctx: ConversationMarkdownRenderContext,
): ConversationMarkdownVNodeChild {
  switch (node.type) {
    case 'text': {
      const content = hasStringProp(node, 'content') ? String((node as RecordLike).content) : ''
      if (!content) return ''
      REFERENCE_TEXT_RE.lastIndex = 0
      if (!REFERENCE_TEXT_RE.test(content)) {
        if (ctx.fadeNewText) {
          return h(StreamingText, { text: content, animateInitial: ctx.fadeInitialText === true })
        }
        return content
      }
      REFERENCE_TEXT_RE.lastIndex = 0
      const parts: ConversationMarkdownVNodeChild[] = []
      let lastIndex = 0
      let match: RegExpExecArray | null = null
      while ((match = REFERENCE_TEXT_RE.exec(content)) !== null) {
        const start = match.index ?? 0
        if (start > lastIndex) {
          parts.push(content.slice(lastIndex, start))
        }
        const raw = match[0]
        const refFromHash = match[1]  // [#aZ3kP9] / [#aZ3kP9@docId] 格式 -> 工作区引用
        const docHint = match[2]      // 可选：@<documentId> 或 @<documentType>:<documentId>

        if (refFromHash) {
          // 编辑器引用：使用 ConversationReferenceNode
          const id = docHint ? `#${refFromHash}@${docHint}` : `#${refFromHash}`
          const n: ReferenceNode = { type: 'reference', id, raw }
          parts.push(h(ConversationReferenceNode, { node: n, turnId: ctx.turnId }))
        } else {
          /**
           * 知识库引用（推荐）：`[@XXXXXX]`
           * 兼容：`[@AAAAAA; @BBBBBB]` / `[@AAAAAA, @BBBBBB]`
           *
           * 处理策略：
           * - 从 raw 中提取所有 `@ref` token；
           * - 逐个渲染为 ConversationCitationNode（展示序号按“在答案中首次出现顺序”重排为 1..N）。
           */
          KB_REF_TOKEN_RE.lastIndex = 0
          const refs: string[] = []
          let m: RegExpExecArray | null = null
          while ((m = KB_REF_TOKEN_RE.exec(raw)) !== null) {
            const r = m[1]
            if (typeof r === 'string' && r.length === REF_LEN) {
              refs.push(r)
            }
          }

          if (refs.length > 0) {
            for (const ref of refs) {
              const key = `@${ref}`
              const displayIndex = getOrAssignCitationDisplayIndex(ctx, key)
              parts.push(
                h(ConversationCitationNode, {
                  citationRef: ref,
                  displayIndex,
                  turnId: ctx.turnId,
                  citation: ctx.citationDependencies?.citations.find(item => item.ref === ref),
                })
              )
            }
          } else {
            // 理论上不应发生：REFERENCE_TEXT_RE 已保证结构里至少有一个 @ref
            // 这里保持 raw 原样输出，避免内容丢失
            parts.push(raw)
          }
        }
        lastIndex = start + raw.length
      }
      if (lastIndex < content.length) {
        parts.push(content.slice(lastIndex))
      }
      return parts
    }
    case 'paragraph': {
      const children = getChildren((node as RecordLike).children)
      const { resources } = ctx
      const images = resources ? readImagesOnly(children) : null
      if (resources && images?.every(image => resources.ownsImage(image.src))) return h(resources.images, { images })
      const paragraphContext = { ...ctx, standaloneImages: findStandaloneLineImages(children) }
      return h('p', { class: 'md-paragraph' }, children.map(child => renderNode(child, paragraphContext)))
    }
    case 'heading': {
      const level = hasNumberProp(node, 'level') ? Number((node as RecordLike).level) : 1
      return h(`h${Math.min(6, Math.max(1, level))}`, { class: 'md-heading' }, getChildren((node as RecordLike).children).map(child => renderNode(child, ctx)))
    }
    case 'blockquote':
      return h('blockquote', { class: 'md-blockquote' }, getChildren((node as RecordLike).children).map(child => renderNode(child, ctx)))
    case 'list': {
      const ordered = hasBooleanProp(node, 'ordered') ? Boolean((node as RecordLike).ordered) : false
      const tag = ordered ? 'ol' : 'ul'
      const start = (node as RecordLike).start
      const attrs = ordered && typeof start === 'number' && Number.isFinite(start) ? { start } : undefined
      const items = getChildren((node as RecordLike).items)
      return h(tag, attrs, items.map(item => renderNode(item, ctx)))
    }
    case 'list_item': {
      return h('li', {}, getChildren((node as RecordLike).children).map(child => renderNode(child, ctx)))
    }
    case 'checkbox':
    case 'checkbox_input': {
      const checked = hasBooleanProp(node, 'checked') ? Boolean((node as RecordLike).checked) : false
      return h('input', {
        type: 'checkbox',
        checked,
        disabled: true,
        class: 'md-task-checkbox',
        'aria-checked': checked ? 'true' : 'false',
      })
    }
    case 'inline_code':
      if (hasStringProp(node, 'code')) {
        const code = String((node as RecordLike).code)
        const trimmed = code.trim()
        const match = INLINE_CODE_REF_RE.exec(trimmed)
        if (match?.[1]) {
          const ref = match[1]
          const docHint = match[2]
          const id = docHint ? `#${ref}@${docHint}` : `#${ref}`
          const n: ReferenceNode = { type: 'reference', id, raw: trimmed }
          return h(ConversationReferenceNode, { node: n, turnId: ctx.turnId })
        }
        return h('code', { class: 'md-inline-code' }, code)
      }
      return h('code', { class: 'md-inline-code' }, '')
    case 'strong':
      return h('strong', {}, getChildren((node as RecordLike).children).map(child => renderNode(child, ctx)))
    case 'emphasis':
      return h('em', {}, getChildren((node as RecordLike).children).map(child => renderNode(child, ctx)))
    case 'strikethrough':
      return h('s', {}, getChildren((node as RecordLike).children).map(child => renderNode(child, ctx)))
    case 'highlight':
      return h('mark', {}, getChildren((node as RecordLike).children).map(child => renderNode(child, ctx)))
    case 'insert':
      return h('ins', {}, getChildren((node as RecordLike).children).map(child => renderNode(child, ctx)))
    case 'subscript':
      return h('sub', {}, getChildren((node as RecordLike).children).map(child => renderNode(child, ctx)))
    case 'superscript':
      return h('sup', {}, getChildren((node as RecordLike).children).map(child => renderNode(child, ctx)))
    case 'hardbreak':
      return h('br')
    case 'link': {
      const href = hasStringProp(node, 'href') ? String((node as RecordLike).href) : '#'
      const title = (node as RecordLike).title
      const children = getChildren((node as RecordLike).children)
      const linkContext = { ...ctx, insideLink: true }
      // 渲染端自己再校验一次链接地址：上游只对 Markdown 链接语法做协议校验，
      // 正文里的原始 HTML `<a href="javascript:…">` 会原样变成链接节点。危险地址只显示链接文字。
      if (isUnsafeHtmlUrl(href, { tagName: 'a', attrName: 'href' })) {
        return h('span', { class: 'md-link-blocked' }, children.map(child => renderNode(child, linkContext)))
      }
      if (ctx.resources?.ownsLink(href)) {
        return h(ctx.resources.link, { key: href, href, title: readPlainText(children) })
      }
      if (isMarkdownFileLocatorCandidate(href)) {
        return h(ConversationResourceLinkNode, {
          key: href,
          href,
          authoredTitle: readPlainText(children),
        })
      }
      return h(
        'a',
        {
          ...webLinkProps(href),
          title: typeof title === 'string' ? title : undefined,
        },
        children.map(child => renderNode(child, linkContext)),
      )
    }
    case 'image': {
      // 决策卡显示提卡时的内容，图片由它自己取；对话消息按当前文件显示。
      const ownedImage = readImage(node)
      if (ctx.resources?.ownsImage(ownedImage.src)) return h(ctx.resources.images, { images: [ownedImage] })
      const image = projectMarkdownImage({ ...readMarkdownImageNode(node), insideLink: ctx.insideLink === true })
      if (image.kind === 'pending') return null
      if (image.kind === 'text') return image.text
      if (image.kind === 'conversation-image') {
        return h(ConversationFileImageNode, {
          key: image.href,
          href: image.href,
          locator: image.locator,
          authoredTitle: image.title,
          alt: image.alt,
          placement: ctx.standaloneImages?.has(node) ? 'line' : 'inline',
        })
      }
      if (image.kind === 'file-link') {
        return h(ConversationResourceLinkNode, {
          key: image.href,
          href: image.href,
          authoredTitle: image.title,
        })
      }
      return h('a', webLinkProps(image.href), image.text)
    }
    case 'thematic_break':
      return h('hr', { class: 'md-hr' })
    case 'table': {
      const headerRowRaw = (node as RecordLike).header
      const rowsRaw = (node as RecordLike).rows
      const headerRow = isParsedNodeLike(headerRowRaw) ? renderNode(headerRowRaw, ctx) : null
      const bodyRows = getChildren(rowsRaw).map(r => renderNode(r, ctx))
      return h('table', { class: 'md-table' }, [
        h('thead', {}, [headerRow]),
        h('tbody', {}, bodyRows),
      ])
    }
    case 'table_row': {
      return h('tr', {}, getChildren((node as RecordLike).cells).map(c => renderNode(c, ctx)))
    }
    case 'table_cell': {
      const header = hasBooleanProp(node, 'header') ? Boolean((node as RecordLike).header) : false
      const tag = header ? 'th' : 'td'
      const align = (node as RecordLike).align
      const style = typeof align === 'string' ? { textAlign: align } : undefined
      return h(tag, { style }, getChildren((node as RecordLike).children).map(child => renderNode(child, ctx)))
    }
    case 'code_block': {
      const language = hasStringProp(node, 'language') ? String((node as RecordLike).language) : 'plaintext'
      const code = hasStringProp(node, 'code') ? String((node as RecordLike).code) : ''
      const raw = hasStringProp(node, 'raw') ? String((node as RecordLike).raw) : code
      const loading = typeof (node as RecordLike).loading === 'boolean' ? Boolean((node as RecordLike).loading) : false
      const n: CodeBlockNode = {
        type: 'code_block',
        language,
        code,
        raw,
        loading,
      }
      // 使用我们已有的代码块组件（复制按钮/高亮/流式光标）
      // 关键：只在代码块仍处于 mid-state（未闭合）时显示流式光标，避免“最后永远一个 |”
      return h(ConversationCodeBlockNode, { node: n, stream: false, loading: n.loading })
    }
    case 'math_inline': {
      const content = hasStringProp(node, 'content') ? String((node as RecordLike).content) : ''
      const loading = hasBooleanProp(node, 'loading') ? Boolean((node as RecordLike).loading) : false
      const n: MathInlineNode = {
        type: 'math_inline',
        content,
        loading,
        raw: hasStringProp(node, 'raw') ? String((node as RecordLike).raw) : `$${content}$`,
      }
      return h(ConversationMathInlineNode, { node: n, isStreaming: ctx.isStreaming })
    }
    case 'math_block': {
      const content = hasStringProp(node, 'content') ? String((node as RecordLike).content) : ''
      const loading = hasBooleanProp(node, 'loading') ? Boolean((node as RecordLike).loading) : false
      const n: MathBlockNode = {
        type: 'math_block',
        content,
        loading,
        raw: hasStringProp(node, 'raw') ? String((node as RecordLike).raw) : `$$${content}$$`,
      }
      return h(ConversationMathBlockNode, { node: n, isStreaming: ctx.isStreaming })
    }
    case 'reference': {
      const id = hasStringProp(node, 'id') ? String((node as RecordLike).id) : ''
      const raw = hasStringProp(node, 'raw') ? String((node as RecordLike).raw) : id
      /**
       * 重要：stream-markdown-parser 内置 legacy reference 规则，会把纯数字的 [1] 解析成 reference 节点。
       * 新引用体系不再支持数字引用，因此：
       * - 遇到纯数字 reference：按“普通文本”原样输出，避免误当段落引用（#1）
       * - 其他 reference：仍按编辑器段落引用处理（[#XXXXXX] -> ConversationReferenceNode）
       */
      if (id && /^\d+$/.test(id)) {
        return raw
      }

      const n: ReferenceNode = { type: 'reference', id, raw }
      return h(ConversationReferenceNode, { node: n, turnId: ctx.turnId })
    }
    case 'details': {
      const attrs = normalizeCustomAttrs((node as RecordLike).attrs)
      const content = hasStringProp(node, 'content') ? String((node as RecordLike).content) : ''
      const children = ctx.parseMarkdown ? ctx.parseMarkdown(content, !ctx.isStreaming) : []
      const mergedAttrs = {
        ...(attrs ?? {}),
        class: mergeClassValue(attrs?.class, 'md-details'),
      }
      return h('details', mergedAttrs, children.map(child => renderNode(child, ctx)))
    }
    case 'summary': {
      const attrs = normalizeCustomAttrs((node as RecordLike).attrs)
      const mergedAttrs = {
        ...(attrs ?? {}),
        class: mergeClassValue(attrs?.class, 'md-summary'),
      }
      const children = getChildren((node as RecordLike).children)
      if (children.length) {
        return h('summary', mergedAttrs, children.map(child => renderNode(child, ctx)))
      }
      const content = hasStringProp(node, 'content') ? String((node as RecordLike).content) : ''
      return h('summary', mergedAttrs, content)
    }
    case 'u': {
      const attrs = normalizeCustomAttrs((node as RecordLike).attrs)
      const mergedAttrs = {
        ...(attrs ?? {}),
        class: mergeClassValue(attrs?.class, 'md-underline'),
      }
      const children = getChildren((node as RecordLike).children)
      if (children.length) {
        return h('u', mergedAttrs, children.map(child => renderNode(child, ctx)))
      }
      const content = hasStringProp(node, 'content') ? String((node as RecordLike).content) : ''
      return h('u', mergedAttrs, content)
    }
    case 'html_inline':
      // 会话里暂时保留：直接输出原始片段（注意：如果未来需要安全控制，应在解析器层做白名单）
      return h('span', { class: 'md-html-inline' }, hasStringProp(node, 'content') ? String((node as RecordLike).content) : '')
    case 'html_block':
      return h('div', { class: 'md-html-block' }, hasStringProp(node, 'content') ? String((node as RecordLike).content) : '')
    default:
      // 未知节点：直接展示 raw，保证内容不丢
      return h('span', { class: 'md-unknown' }, String(node.raw ?? ''))
  }
}

export default defineComponent({
  name: 'ConversationMarkdownRenderer',
  props: {
    content: { type: String, required: true },
    isStreaming: { type: Boolean, default: false },
    /** 流式尾块里新长出的文字淡入；默认关闭，由会话答案正文显式开启。 */
    streamReveal: { type: Boolean, default: false },
    /** 对话轮次 ID（供引用 transfer DOM 标注归属） */
    turnId: { type: String, default: undefined },
    citationDependencies: {
      type: Object as PropType<ConversationCitationDependencySnapshot>,
      default: undefined,
    },
  },
  setup(props) {
    const renderScheduling = inject(CONVERSATION_RENDER_SCHEDULING_PORT_KEY, null)
    // 同一个渲染实例复用同一个 md 对象，避免频繁 new
    // 链接协议用上游默认校验：拦下 javascript:、vbscript:、data: 等危险链接，workspace:、conversation:、
    // file: 照常产出链接节点；文件 locator 再由 Conversation resource-link owner 做结构与权限校验。
    const md = createConversationMarkdown('conversation-message')
    // final=false 时，上游把文末的半成品标记（未闭合的链接、公式、代码等）按“正在打字”处理；
    // 写完的正文必须传 final=true，否则末尾的 `2**32`、`价格是 5$` 之类会被当成没写完。
    // 解析抛错时只让出错的块按原文显示；流式中同一个错误每 50ms 会重现一次，只记一条日志。
    let lastLoggedParseError = ''
    const parseMarkdown = (markdown: string, contentComplete: boolean) => parseMarkdownWithBlockFallback(
      markdown,
      (block, isLastBlock) => parseMarkdownToStructure(block, md, {
        customHtmlTags: ['details', 'summary', 'u'],
        final: contentComplete || !isLastBlock,
      }),
      (failure) => {
        const errorText = String(failure.error)
        if (errorText === lastLoggedParseError) return
        lastLoggedParseError = errorText
        console.error('[ConversationMarkdownRenderer] Markdown 解析失败，出错的块按原文显示', {
          turnId: props.turnId,
          contentLength: markdown.length,
          contentComplete,
          failedBlocks: failure.failedBlocks,
          totalBlocks: failure.totalBlocks,
          error: failure.error,
        })
      },
    )

    const nodes = shallowRef<ParsedNode[]>([])
    const citationDisplayState: ConversationMarkdownRenderContext['citationDisplayState'] = {
      map: new Map<string, number>(),
      next: 1,
    }
    let parsedMarkdown = ''
    let parsedContentComplete = false
    /**
     * 渲染器首次提交并渲染完之后才长出来的文字节点才需要整段淡入；
     * 挂载时已有的内容（虚拟列表重挂载、刷新恢复）直接显示，不做动画。
     * 挂载时正文为空则一开始就算“新长出”。
     */
    let revealInitialText = props.content === ''
    let initialCommitSeen = false
    /**
     * 这个渲染实例是否流式过：流式过的消息里，所有文字节点都由 StreamingText 承载，直到卸载。
     * 若只在“正在增长的尾块”里使用，块封口时组件会被换成普通字符串，
     * 那一刻仍在淡入的半透明字符会瞬间变成不透明，产生局部亮度跳变；
     * 这与滚动提交晚一帧造成的整层位置跳变是两个独立问题。
     * 从未流式过的历史消息不用组件，没有额外开销。
     */
    let hasStreamed = props.isStreaming
    /** 流式开始时已存在的块数：这些块里已有的文字不整段淡入，只淡入之后追加的部分。 */
    let streamStartBlockCount = 0
    /**
     * 已经渲染过的块下标。块类型翻转（段落变列表、表头变表格）会让同一下标的块整体重挂载，
     * 重挂载时里面已经可见的文字不能再从透明重新淡入，否则就是一次闪烁。
     */
    const renderedBlockIndexes = new Set<number>()
    watch(
      () => props.isStreaming,
      streaming => {
        if (!streaming || hasStreamed) return
        hasStreamed = true
        streamStartBlockCount = nodes.value.length
      },
      { flush: 'sync' },
    )
    const parseDebug = createMarkdownParseDebug(import.meta.env.VITE_CONVERSATION_MARKDOWN_DEBUG)

    /**
     * 中文说明（性能）：
     * - 关键卡顿根因候选之一：流式输出阶段，content 会持续增长且更新频繁；
     * - 若每个 chunk 都做一次“全量 parse”，耗时会随 contentLength 线性增长，表现为“越到后面越卡”；
     * - 这里引入节流：isStreaming=true 时，最多每 50ms 解析一次，把 burst 合并掉。
     */
    const STREAM_PARSE_THROTTLE_MS = 50
    /**
     * 开启 streamReveal 时，展示内容本身已经被节奏器匀速放出，不再需要 50ms 的“合并突发”节流；
     * 解析间隔改为按实际解析耗时自适应：耗时的 5 倍，夹在一帧（16ms）与 50ms 之间，
     * 让解析最多占用约 1/5 的主线程时间，长文本自动退回到 50ms。
     */
    const MIN_REVEAL_PARSE_THROTTLE_MS = 16
    let parseCostEmaMs = 0
    const resolveParseThrottleMs = (): number => {
      if (!props.streamReveal) return STREAM_PARSE_THROTTLE_MS
      return Math.min(
        STREAM_PARSE_THROTTLE_MS,
        Math.max(MIN_REVEAL_PARSE_THROTTLE_MS, Math.ceil(parseCostEmaMs * 5)),
      )
    }
    const parseAndSetNodes = (
      { markdown, contentComplete }: MarkdownParseInput,
      reason: 'immediate' | 'throttled',
    ) => {
      void reason
      const parseStartedAt = performance.now()
      const nextNodes = parseMarkdown(markdown, contentComplete)
      parseCostEmaMs = parseCostEmaMs === 0
        ? performance.now() - parseStartedAt
        : parseCostEmaMs * 0.8 + (performance.now() - parseStartedAt) * 0.2
      const isAppendOnly = markdown.startsWith(parsedMarkdown)
      if (!isAppendOnly) {
        citationDisplayState.map.clear()
        citationDisplayState.next = 1
        renderedBlockIndexes.clear()
      }
      const reconciled = reconcileStreamingMarkdownNodes({
        previousMarkdown: parsedMarkdown,
        nextMarkdown: markdown,
        previousNodes: nodes.value,
        nextNodes,
        contentJustCompleted: contentComplete && !parsedContentComplete,
      })
      // 写完时的重解析多半与流式最后一版逐块相同：保持原数组，不让整组块重新渲染。
      const unchanged = reconciled.length === nodes.value.length
        && reconciled.every((node, index) => node === nodes.value[index])
      if (!unchanged) nodes.value = reconciled
      parsedMarkdown = markdown
      parsedContentComplete = contentComplete
      if (!initialCommitSeen) {
        initialCommitSeen = true
        void nextTick().then(() => { revealInitialText = true })
      }
    }
    const parseScheduler = createMarkdownParseScheduler({
      throttleMs: resolveParseThrottleMs,
      parse: parseAndSetNodes,
    })

    watch(
      () => renderScheduling?.isContentWidthChanging() ?? false,
      isChanging => parseScheduler.setSuspended(isChanging),
      { immediate: true, flush: 'sync' },
    )

    onBeforeUnmount(() => {
      parseScheduler.dispose()
    })

    /**
     * 匀速吐字：开启 streamReveal 且正在流式时，解析的是“追着真实内容走”的展示内容；
     * 其余情况（流式结束、挂载时已有内容、被替换、页面不可见）始终等于真实内容，
     * 因此封口提交的永远是完整正文，且只提交一次。
     */
    const { revealedContent } = useStreamingRevealContent({
      content: () => props.content,
      isStreaming: () => props.isStreaming,
      enabled: () => props.streamReveal,
    })
    const effectiveContent = computed(() =>
      props.streamReveal && props.isStreaming ? revealedContent.value : props.content,
    )

    watch(
      () => [effectiveContent.value, props.isStreaming] as const,
      ([markdown, isStreaming]) => {
        // ✅ 性能策略：流式阶段节流解析；非流式则立即解析，保证最终态准确
        // 例外：开启 markdown debug 且命中高信号内容时，强制立即解析，便于定位公式漂移根因
        const input = { markdown, contentComplete: !isStreaming }
        if (parseDebug.shouldParseImmediately(markdown)) {
          parseScheduler.update(input, 'immediate')
        } else if (isStreaming) {
          parseScheduler.update(input, 'throttled')
        } else {
          parseScheduler.update(input, 'immediate')
        }

        parseDebug.inspect(markdown, nodes.value, isStreaming)
      },
      { immediate: true },
    )

    return () => {
      return h(
        'div',
        { class: 'conversation-markdown-renderer' },
        nodes.value.map((node, index) => {
          const fadeInitialText = revealInitialText && index >= streamStartBlockCount && !renderedBlockIndexes.has(index)
          renderedBlockIndexes.add(index)
          return h(ConversationMarkdownBlock, {
            key: `${index}:${node.type}`,
            node,
            isStreaming: props.isStreaming && index === nodes.value.length - 1,
            fadeNewText: props.streamReveal && hasStreamed,
            fadeInitialText,
            parseMarkdown,
            renderNode,
            turnId: props.turnId,
            citationDependencies: props.citationDependencies,
            citationDisplayState,
          })
        }),
      )
    }
  },
})
