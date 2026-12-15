// apps/renderer/shared/utils/markdownSerializer.ts
import { MarkdownSerializer, MarkdownSerializerState } from 'prosemirror-markdown'
import { Fragment, Mark as ProseMirrorMark, Node as ProsemirrorNode } from 'prosemirror-model'
import {
  serializeMarkdownImage,
  MarkdownAnnotationsSchema,
  MarkdownChartSpecSchema,
  encodeMarkdownChartFence,
  encodeMarkdownEmptyBlockAnnotationAnchorComment,
  encodeMarkdownAnnotationComment,
} from '@app/schemas'

// 类型定义
type NodeSerializer = (state: MarkdownSerializerState, node: ProsemirrorNode, parent: ProsemirrorNode, index: number) => void
type MarkBoundaryResolver = (
  state: MarkdownSerializerState,
  mark: ProseMirrorMark,
  parent: ProsemirrorNode,
  index: number,
) => string
type MarkSerializer = {
  open: string | MarkBoundaryResolver
  close: string | MarkBoundaryResolver
  mixable?: boolean
  expelEnclosingWhitespace?: boolean
  escape?: boolean
}

/**
 * ==================== 类型安全辅助（禁止 any 类型断言） ====================
 *
 * prosemirror-markdown 的 MarkdownSerializerState 在类型定义上没有暴露：
 * - state.options
 * - state.nodes
 *
 * 但运行时确实存在，因此我们用 `unknown` + 结构化类型做安全收敛，避免 `as any`。
 */
type LineBreakStyle = 'newline'

type MarkdownSerializerOptionsLike = {
  escapeSpecialChars?: boolean
  lineBreakStyle?: LineBreakStyle
  labels?: MarkdownSerializerLabels
}

type MarkdownSerializerStateLike = MarkdownSerializerState & {
  options?: MarkdownSerializerOptionsLike
  nodes?: Record<string, unknown>
}

function getLineBreakStyle(state: MarkdownSerializerState): LineBreakStyle | undefined {
  const s = state as unknown as MarkdownSerializerStateLike
  return s.options?.lineBreakStyle
}

function shouldEscapeText(state: MarkdownSerializerState, node: ProsemirrorNode): boolean {
  const s = state as unknown as MarkdownSerializerStateLike
  // 行内代码里反斜杠是字面内容，任何设置下都不转义。
  return s.options?.escapeSpecialChars !== false && !hasInlineCodeMark(node)
}

/** 竖线在单元格里是列分隔符，行内代码和不转义模式下也必须写成 \|，否则这一行会多出一列。 */
function escapeCellPipes(text: string): string {
  return text.replace(/\|/g, '\\|')
}

/**
 * 单元格只能占一行，文字里的换行先压成空格。
 * prosemirror-markdown 遇到最内层的行内代码会直接拼出反引号和原文，不经过 text 序列化，所以它的竖线要在这里处理。
 */
function prepareCellContent(cell: ProsemirrorNode): ProsemirrorNode {
  const children: ProsemirrorNode[] = []
  cell.forEach(child => {
    if (!child.isText || !child.text) {
      children.push(child)
      return
    }
    const flattened = child.text.replace(/\r\n?|\n/g, ' ')
    const text = isInnermostInlineCodeNode(child) ? escapeCellPipes(flattened) : flattened
    children.push(text === child.text ? child : cell.type.schema.text(text, child.marks))
  })
  return cell.copy(Fragment.fromArray(children))
}

function getNodesBag(state: MarkdownSerializerState): Record<string, unknown> {
  const s = state as unknown as MarkdownSerializerStateLike
  return s.nodes ?? {}
}

export interface MarkdownSerializerLabels {
  bibliographyTitle: string
  imageAlt: string
  imageDescription: (params: {
    alt: string
    width?: number | string
    height?: number | string
  }) => string
}

const DEFAULT_MARKDOWN_SERIALIZER_LABELS: MarkdownSerializerLabels = {
  bibliographyTitle: 'References',
  imageAlt: 'Image',
  imageDescription: ({ alt, width, height }) => {
    let description = `[Image: ${alt}`
    if (width || height) {
      if (width) description += `, width ${width}px`
      if (height) description += `, height ${height}px`
    }
    return `${description}]`
  },
}

function getMarkdownSerializerLabels(state: MarkdownSerializerState): MarkdownSerializerLabels {
  const s = state as unknown as MarkdownSerializerStateLike
  return s.options?.labels ?? DEFAULT_MARKDOWN_SERIALIZER_LABELS
}

function normalizeSerializeOptions(options: unknown): Record<string, unknown> {
  if (!options || typeof options !== 'object') return {}
  // options 可能来自第三方调用方，这里只做结构化收敛，避免 any
  return options as Record<string, unknown>
}

function hasEmptyMarkdownAnnotationTarget(node: ProsemirrorNode): boolean {
  const child = node.firstChild
  return child?.type.name === 'baseBlock' && child.content.size === 0
}

function hasInlineCodeMark(node: ProsemirrorNode): boolean {
  return node.marks.some(mark => mark.type.name === 'code')
}

function isInnermostInlineCodeNode(node: ProsemirrorNode): boolean {
  const lastMark = node.marks[node.marks.length - 1]
  return node.isText && lastMark?.type.name === 'code'
}

/**
 * 为当前行内代码段计算 CommonMark 安全反引号围栏与首尾空格填充。
 *
 * - 当 `code` 是最内层 mark 时，prosemirror-markdown 逐节点触发 open/close，直接读取该节点文本；
 * - 当 `code` 外还叠有 revisionMark 等透传 mark 时，跨相邻同组节点连续打开/关闭，需要汇总整段文本，
 *   确保 open 与 close 算出相同长度的反引号围栏。
 */
function readInlineCodeSpanContent(parent: ProsemirrorNode, index: number, side: 'open' | 'close'): string {
  const anchorIndex = side === 'open' ? index : index - 1
  if (anchorIndex < 0 || anchorIndex >= parent.childCount) return ''
  const anchor = parent.child(anchorIndex)
  if (!hasInlineCodeMark(anchor)) return ''
  if (isInnermostInlineCodeNode(anchor)) {
    return anchor.text ?? ''
  }

  let start = anchorIndex
  while (start > 0) {
    const prev = parent.child(start - 1)
    if (!hasInlineCodeMark(prev) || isInnermostInlineCodeNode(prev)) break
    start -= 1
  }
  let end = anchorIndex
  while (end + 1 < parent.childCount) {
    const next = parent.child(end + 1)
    if (!hasInlineCodeMark(next) || isInnermostInlineCodeNode(next)) break
    end += 1
  }
  let combined = ''
  for (let i = start; i <= end; i += 1) {
    combined += parent.child(i).text ?? ''
  }
  return combined
}

function computeInlineCodeDelimiter(content: string, side: 'open' | 'close'): string {
  // code span 内反斜杠不是转义：必须选用严格长于正文反引号序列的 delimiter，避免插入字面反斜杠。
  const longest = (content.match(/`+/g) ?? []).reduce((length, run) => Math.max(length, run.length), 0)
  const fence = '`'.repeat(longest + 1)
  const needsPadding =
    /^`|`$/.test(content) || (/^ .* $/.test(content) && /[^ ]/.test(content))
  if (!needsPadding) return fence
  return side === 'open' ? `${fence} ` : ` ${fence}`
}

function selectCodeBlockFence(language: string, content: string): string {
  // 反引号 info string 禁止包含反引号，语言含反引号时改用 tilde 围栏；围栏长度严格大于正文中最长同类序列。
  const marker = language.includes('`') ? '~' : '`'
  const runs = content.match(marker === '`' ? /`+/g : /~+/g) ?? []
  const fenceLength = runs.reduce((length, run) => Math.max(length, run.length + 1), 3)
  return marker.repeat(fenceLength)
}

function renderListItem(state: MarkdownSerializerState, node: ProsemirrorNode, continueList: boolean) {
  const lineBreakStyle = getLineBreakStyle(state)

  // 根据 level 进行缩进，每个 level 两个空格
  state.write(state.repeat('  ', node.attrs.level))

  // 列表 marker：
  // 显式来源编号与 marker 保留；旧节点未记录 marker 时使用 canonical 默认。
  if (node.attrs.listType === 'ordered') {
    const startRaw = node.attrs.start
    const start =
      typeof startRaw === 'number' && Number.isFinite(startRaw) && startRaw >= 0
        ? Math.floor(startRaw)
        : 1
    state.write(`${start}${node.attrs.marker === ')' ? ')' : '.'} `)
  } else {
    state.write(`${node.attrs.marker === '+' || node.attrs.marker === '*' ? node.attrs.marker : '-'} `)
  }

  state.renderInline(node)

  if (lineBreakStyle === 'newline') {
    state.write('\\n')
  } else if (continueList) {
    // 下一项继续同一紧凑列表：公开 API 只写换行，不安排段落间空行。
    state.ensureNewLine()
  } else {
    state.closeBlock(node)
  }
}

// 定义节点序列化规则
const nodes: { [key: string]: NodeSerializer } = {
  doc(state, node) {
    state.renderContent(node)
  },
  text(state, node) {
    state.text(node.text || '')
  },
  rootBlock(state, node, parent, index) {
    const child = node.firstChild
    const next = index + 1 < parent.childCount ? parent.child(index + 1).firstChild : null
    const continueList = child?.type.name === 'listItemBlock' &&
      next?.type.name === 'listItemBlock' && next.attrs.separatorBefore === 'tight'
    const annotations = MarkdownAnnotationsSchema.parse(node.attrs.annotations ?? [])
    const needsEmptyBlockAnchor = annotations.length > 0 && hasEmptyMarkdownAnnotationTarget(node)
    if (needsEmptyBlockAnchor) {
      state.write(encodeMarkdownEmptyBlockAnnotationAnchorComment())
      state.closeBlock(node)
    } else if (child?.type.name === 'listItemBlock') {
      renderListItem(state, child, continueList && annotations.length === 0)
    } else {
      state.renderContent(node)
    }
    for (const [annotationIndex, annotation] of annotations.entries()) {
      state.ensureNewLine()
      state.write(encodeMarkdownAnnotationComment(annotation))
      if (continueList && annotationIndex === annotations.length - 1) state.ensureNewLine()
      else state.closeBlock(node)
    }
  },
  baseBlock(state, node) {
    const lineBreakStyle = getLineBreakStyle(state)

    if (lineBreakStyle === 'newline') {
      // "newline" 模式：将所有内容都放在同一行，用字面量 \n 分隔
      if (node.content.size === 0) {
        // 空块：写入字面量 \n
        state.write('\\n')
      } else {
        // 有内容的块：渲染内容，然后添加字面量 \\n\\n 作为分隔符
        state.renderInline(node)
        state.write('\\n\\n')
      }
      return
    }

    // 默认行为：类似于段落
    state.renderInline(node)
    state.closeBlock(node)
  },
  headingBlock(state, node) {
    const lineBreakStyle = getLineBreakStyle(state)

    // 根据 level 属性生成对应数量的 '#'
    state.write(state.repeat('#', node.attrs.level) + ' ')
    // “## ”之后不再是行首，“1. 背景”这类标题不需要写成“1\\. 背景”。
    state.renderInline(node, false)

    if (lineBreakStyle === 'newline') {
      // "newline" 模式：使用字面量分隔符
      state.write('\\n\\n')
    } else {
      // 标准模式：使用正常的块分隔
      state.closeBlock(node)
    }
  },
  quoteBlock(state, node) {
    const lineBreakStyle = getLineBreakStyle(state)

    state.write('> ')
    state.renderInline(node)

    if (lineBreakStyle === 'newline') {
      state.write('\\n\\n')
    } else {
      state.closeBlock(node)
    }
  },
  codeBlock(state, node) {
    const lineBreakStyle = getLineBreakStyle(state)
    const language = typeof node.attrs.language === 'string' ? node.attrs.language : ''
    const fence = selectCodeBlockFence(language, node.textContent)

    if (lineBreakStyle === 'newline') {
      // "newline" 模式：所有内容都在一行，包括代码块
      state.write(fence + language + '\\n')
      state.write(node.textContent.replace(/\n/g, '\\n')) // 将代码中的换行也转为字面量
      state.write('\\n' + fence + '\\n\\n')
    } else {
      // 标准模式
      state.write(fence + language + '\n')
      state.text(node.textContent, false)
      state.ensureNewLine()
      state.write(fence)
      state.closeBlock(node)
    }
  },
  listItemBlock(state, node) {
    renderListItem(state, node, false)
  },
  table(state, node) {
    const lineBreakStyle = getLineBreakStyle(state)

    // The `table` node itself doesn't render anything, it just contains rows.
    // We delegate the rendering to the `tableRow` children.
    state.renderContent(node)

    if (lineBreakStyle === 'newline') {
      state.write('\\n\\n')
    } else {
      state.closeBlock(node)
    }
  },
  tableRow(state, node) {
    const lineBreakStyle = getLineBreakStyle(state)

    // Render the row with pipes.
    state.write('| ')
    node.forEach((cell, _, i) => {
      if (i > 0) state.write(' | ')
      state.renderContent(cell) // This will call tableCell/tableHeader serializers.
    })
    state.write(' |')

    if (lineBreakStyle === 'newline') {
      state.write('\\n')
    } else {
      state.ensureNewLine()
    }

    // After rendering the row, check if it was a header row.
    // If so, render the separator line underneath.
    const firstCell = node.firstChild
    if (firstCell && firstCell.type.name === 'tableHeader') {
      state.write('|')
      node.forEach(cell => {
        const align = cell.attrs.align
        state.write(`${align === 'left' ? ':---' : align === 'right' ? '---:' : align === 'center' ? ':---:' : '---'}|`)
      })
      if (lineBreakStyle === 'newline') {
        state.write('\\n')
      } else {
        state.ensureNewLine()
      }
    }
  },
  tableHeader(state, node) {
    // Delegate rendering to the content block inside the header cell.
    state.renderContent(node)
  },
  tableCell(state, node) {
    // Delegate rendering to the content block inside the cell.
    state.renderContent(node)
  },
  tableCellContentBlock(state, node) {
    // 这里需要临时替换 text 和 hardBreak 的序列化，避免表格单元格中出现换行。
    // 注意：state.nodes 在运行时存在，但类型未暴露，因此通过 getNodesBag 安全访问。
    const nodesBag = getNodesBag(state)
    const originalTextSerializer = nodesBag['text']
    const originalHardBreakSerializer = nodesBag['hardBreak']

    nodesBag['text'] = (currentState: MarkdownSerializerState, textNode: ProsemirrorNode) => {
      if (!textNode.text) return
      const text = shouldEscapeText(currentState, textNode) ? currentState.esc(textNode.text) : textNode.text
      currentState.text(escapeCellPipes(text), false)
    }

    nodesBag['hardBreak'] = (currentState: MarkdownSerializerState, _node: ProsemirrorNode) => {
      // 在表格中，将 hardBreak 序列化为 <br> 标签
      currentState.write('<br>')
    }

    // 单元格不是块的开头，“- ”“1. ”在这里没有列表含义，不按行首规则转义。
    state.renderInline(prepareCellContent(node), false)

    // Restore the original serializers to not affect other parts of the document.
    nodesBag['text'] = originalTextSerializer
    nodesBag['hardBreak'] = originalHardBreakSerializer
  },
  bibliographyBlock(state, node) {
    /**
     * 参考文献块（系统块）序列化（根因修复）
     *
     * 根因：
     * - BibliographyBlock 是 atom NodeView，真实条目来自 citation 派生状态；
     * - 但在 Markdown 序列化阶段我们拿不到派生状态，因此只能输出一个“可读占位”；
     * - 关键目标是：不要因为不支持该 token 而导致整个 Markdown 序列化失败（复制/导出回退）。
     */
    const lineBreakStyle = getLineBreakStyle(state)

    // 使用二级标题，外部应用（Notion/Markdown 渲染器）兼容性最好
    state.write(`## ${getMarkdownSerializerLabels(state).bibliographyTitle}`)

    if (lineBreakStyle === 'newline') {
      state.write('\\n\\n')
    } else {
      state.closeBlock(node)
    }
  },
  horizontalRuleBlock(state, node) {
    const lineBreakStyle = getLineBreakStyle(state)

    state.write('---')

    if (lineBreakStyle === 'newline') {
      state.write('\\n\\n')
    } else {
      state.closeBlock(node)
    }
  },
  imageBlock(state, node) {
    const lineBreakStyle = getLineBreakStyle(state)

    state.write(serializeMarkdownImage(node.attrs))

    if (lineBreakStyle === 'newline') {
      state.write('\\n\\n')
    } else {
      state.closeBlock(node)
    }
  },
  latexBlock(state, node) {
    const lineBreakStyle = getLineBreakStyle(state)

    if (lineBreakStyle === 'newline') {
      // "newline" 模式：所有内容都在一行，包括代码块
      state.write('$$\\n')
      state.write((node.attrs.latexSource || '').replace(/\n/g, '\\n')) // 将代码中的换行也转为字面量
      state.write('\\n$$\\n\\n')
    } else {
      // 标准模式
      state.write('$$\n')
      state.text(node.attrs.latexSource || '', false)
      state.ensureNewLine()
      state.write('$$')
      state.closeBlock(node)
    }
  },
  chartBlock(state, node) {
    // 与后端 serializer 共用 canonical 围栏；spec 损坏时失败，不输出空块掩盖数据问题。
    const fence = encodeMarkdownChartFence(MarkdownChartSpecSchema.parse(node.attrs.spec))
    if (getLineBreakStyle(state) === 'newline') {
      state.write(fence.replace(/\n/g, '\\n'))
      state.write('\\n\\n')
      return
    }
    state.write(fence)
    state.closeBlock(node)
  },
  // 新增：内联 LaTeX 节点，序列化为 $...$
  inlineLatex(state, node) {
    // 优先从 attrs 读取源字符串，否则回退到 textContent
    const source =
      node.attrs && typeof node.attrs.latexSource === 'string'
        ? (node.attrs.latexSource as string)
        : node.textContent || ''
    // 避免内容中的 $ 破坏包裹符
    const escaped = source.replace(/\$/g, '\\$')
    state.write(`$${escaped}$`)
  },
  documentReference(state, node) {
    const project = node.type.spec.documentReferenceMarkdown;
    if (typeof project !== 'function') throw new Error('Document reference Markdown projection is not registered.');
    const text: unknown = project(node);
    if (typeof text !== 'string') throw new Error('Document reference Markdown projection must return text.');
    state.write(text);
  },
  citationNode(state, node) {
    // 编号是编辑器视图派生值；Markdown 必须投影稳定的 canonical ref。
    const ref = typeof node.attrs.ref === 'string' ? node.attrs.ref.trim() : ''
    if (ref) {
      state.write(`[@${ref}]`)
      return
    }
    state.write(node.attrs.sourceType === 'manual' ? '【manual citation】' : '【invalid citation】')
  },
}

// 定义标记序列化规则 (如果需要)
const marks: { [key: string]: MarkSerializer } = {
  // 加粗（对应 tiptap 的 mark 名称：bold）
  bold: { open: '**', close: '**', mixable: true, expelEnclosingWhitespace: true },
  // 斜体（对应 tiptap 的 mark 名称：italic）
  italic: { open: '*', close: '*', mixable: true, expelEnclosingWhitespace: true },
  // 行内代码：不转义内部字符、不把代码内空格挤出反引号，并按正文自动选择足够长的反引号围栏
  code: {
    open: (_state, _mark, parent, index) =>
      computeInlineCodeDelimiter(readInlineCodeSpanContent(parent, index, 'open'), 'open'),
    close: (_state, _mark, parent, index) =>
      computeInlineCodeDelimiter(readInlineCodeSpanContent(parent, index, 'close'), 'close'),
    escape: false,
  },
  // 删除线
  strike: { open: '~~', close: '~~', mixable: true, expelEnclosingWhitespace: true },
  link: {
    open: '[',
    close: (_state, mark) => {
      const href = String(mark.attrs.href ?? '').replace(/[()]/g, '\\$&')
      const title =
        typeof mark.attrs.title === 'string' && mark.attrs.title.length > 0
          ? ` "${mark.attrs.title.replace(/"/g, '\\"')}"`
          : ''
      return `](${href}${title})`
    },
    mixable: false,
  },
  /**
   * ==================== 自定义 Mark：Markdown 无法完整表达时的“透传”策略 ====================
   *
   * 根因说明（中文）：
   * - prosemirror-markdown 遇到未声明的 mark，会直接抛错：
   *   `Mark type xxx not supported by Markdown renderer`
   * - 我们编辑器里有多种自定义 mark（revisionMark / textColor / textHighlight 等），
   *   若不在这里声明，就会导致“复制/导出 Markdown 失败并回退”，进而影响剪贴板的语义化 HTML 输出。
   *
   * 策略：
   * - 这些 mark 的“语义/样式”在 Markdown 里难以一一对应；
   * - 但其包裹的**可见文本**必须保留；
   * - 因此采用 open/close 为空字符串的方式“只保留文本，不保留 mark 语义”，避免抛错。
   */
  revisionMark: { open: '', close: '', mixable: true },
  textColor: { open: '', close: '', mixable: true },
  textHighlight: { open: '', close: '', mixable: true },
}

// 导出设置类型
export interface MarkdownExportSettings {
  /** 默认 true，结果可以无损读回。false 只用于给人看的纯文本剪贴板，不能再按 Markdown 解析。 */
  escapeSpecialChars?: boolean
  lineBreakStyle?: 'standard' | 'newline'
  labels?: MarkdownSerializerLabels
}

/** 正文里字面写出的标签和实体（`<b>`、`&amp;`）。库默认不转义它们，读回时会变成格式或别的字符；后端序列化也转义这两类。 */
const LITERAL_HTML_PATTERN = /<(?=[!/?a-zA-Z])|&(?=(?:#\d+|#x[\da-fA-F]+|[a-zA-Z][a-zA-Z0-9]+);)/g

// 创建具有设置的序列化器工厂函数
export function createMarkdownSerializer(settings: MarkdownExportSettings = {}) {
  const { lineBreakStyle = 'standard' } = settings

  // 修改节点序列化规则以支持设置
  const customNodes = { ...nodes }

  // 添加 hardBreak 节点的自定义序列化逻辑
  customNodes.hardBreak = (state: MarkdownSerializerState, _node: ProsemirrorNode) => {
    if (lineBreakStyle === 'newline') {
      // "newline" 风格：写入字面量 `\n`
      state.write('\\n')
    } else {
      // "standard" 风格：写入 Markdown 标准的硬换行（两个空格 + 换行符）
      state.write('  \n')
    }
  }

  // 转义只由 prosemirror-markdown 做一次：它只转有 Markdown 含义的字符，并处理行首的“# ”“- ”“1. ”。
  // 在这里再叠一层自写的替换会得到两层反斜杠，或漏掉行首规则，使正文在重新打开后变成标题或列表。
  customNodes.text = (state: MarkdownSerializerState, node: ProsemirrorNode) => {
    if (node.text) state.text(node.text, shouldEscapeText(state, node))
  }

  const serializer = new MarkdownSerializer(customNodes, marks, { escapeExtraCharacters: LITERAL_HTML_PATTERN })

  // 包装 serialize 方法以应用最终处理
  const originalSerialize = serializer.serialize.bind(serializer)
  serializer.serialize = function (content: ProsemirrorNode, options?: unknown) {
    // 将 markdown-it 风格的 options 传递给 state
    // 这使得我们可以在节点序列化函数中访问 lineBreakStyle
    const stateOptions = { ...normalizeSerializeOptions(options), ...settings }

    // @ts-expect-error - ProseMirror-markdown 的类型定义未暴露自定义 state options
    const result = originalSerialize(content, stateOptions)

    return result
  }

  return serializer
}

// 保持向后兼容的默认导出
export const markdownSerializer = createMarkdownSerializer()

/**
 * 剪贴板专用序列化器（不转义特殊字符）
 *
 * 根因说明（中文）：
 * - 默认 markdownSerializer 为了“导出到 Markdown 文件更安全”，会转义 `[` `]` 等字符；
 * - 但当外部应用（如 Notion）选择读取剪贴板的 `text/plain` 时，这些转义会直接显示成反斜杠：
 *   例如 `[8][5]` 变成 `\\[8\\]\\[5\\]`，影响阅读。
 *
 * 因此在剪贴板场景下，我们禁用 escapeSpecialChars，只保留用户看到的原始文本。
 */
export const clipboardMarkdownSerializer = createMarkdownSerializer({ escapeSpecialChars: false })
