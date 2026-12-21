// apps/renderer/shared/utils/markdownSerializer.ts
import { MarkdownSerializer, MarkdownSerializerState } from 'prosemirror-markdown'
import { Fragment, Node as ProsemirrorNode } from 'prosemirror-model'
import {
  serializeMarkdownImage,
  MarkdownAnnotationsSchema,
  MarkdownChartSpecSchema,
  encodeMarkdownChartFence,
  encodeMarkdownEmptyBlockAnnotationAnchorComment,
  encodeMarkdownAnnotationComment,
} from '@app/schemas'
import {
  MARKDOWN_INLINE_MARK_PRIORITY,
  markdownInlineWrappers,
  renderMarkdownInlineSegments,
  type MarkdownInlineSegment,
  escapeMarkdownBlockStart,
  escapePipeTableCell,
  createMarkdownListLayout,
  indentMarkdownListComment,
  indentMarkdownListContinuation,
  markdownListItem,
  type MarkdownListLayout,
  formatListItemInlineMarkdown,
  protectMarkdownLeadingWhitespace,
  protectQuoteLeadingWhitespace,
  selectMarkdownHardBreakToken,
  unescapeLeadingTaskListPrefix,
  type MarkdownInlineHardBreakNeighbor,
} from '@linnya/markdown-domain/editing'

// 类型定义
type NodeSerializer = (state: MarkdownSerializerState, node: ProsemirrorNode, parent: ProsemirrorNode, index: number) => void
type MarkSerializer = { open: string; close: string }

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

type MarkdownSerializerStateConstructor = new (
  nodes: { [key: string]: NodeSerializer },
  marks: { [key: string]: MarkSerializer },
  options: Record<string, unknown>,
) => MarkdownSerializerState & {
  out: string
  atBlockStart: boolean
  marks: { [key: string]: MarkSerializer }
  nodes: Record<string, unknown>
  getMark(name: string): MarkSerializer
}

const BaseMarkdownSerializerState =
  MarkdownSerializerState as unknown as MarkdownSerializerStateConstructor

/**
 * 节点投影与转义仍由 prosemirror-markdown 和各节点的 serializer 完成。
 * 必须等整段的相邻文字、代码和引用就位，才能与 JSON 写出共用同一个连续样式范围。
 */
class OrderedMarkMarkdownSerializerState extends BaseMarkdownSerializerState {
  override renderInline(parent: ProsemirrorNode, fromBlockStart = true): void {
    if (parent.childCount === 0) return
    // 先完成上一块的换行，避免它成为本段第一个强调范围的一部分。
    this.write()
    const prefix = this.out
    const segments: MarkdownInlineSegment[] = []
    parent.forEach((node, _offset, index) => {
      const syntax = node.marks.map(mark => {
        // 未注册的 mark 仍走原库的严格报错路径。
        this.getMark(mark.type.name)
        return { type: mark.type.name, attrs: mark.attrs }
      })
      const wrappers = markdownInlineWrappers(syntax)
      this.atBlockStart = fromBlockStart && index === 0 && wrappers.length === 0
      this.out = ''
      this.render(node, parent, index)
      segments.push({ text: this.out, wrappers })
    })
    this.out = prefix + renderMarkdownInlineSegments(segments)
    this.atBlockStart = false
  }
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

/** 单元格只能占一行，先压平文本节点中的换行，确保外层标记的空白收敛规则不跨行失配。 */
function flattenCellTextNewlines(cell: ProsemirrorNode): ProsemirrorNode {
  const children: ProsemirrorNode[] = []
  cell.forEach(child => {
    if (!child.isText || !child.text) {
      children.push(child)
      return
    }
    const flattened = child.text.replace(/\r\n?|\n/g, ' ')
    children.push(flattened === child.text ? child : cell.type.schema.text(flattened, child.marks))
  })
  return cell.copy(Fragment.fromArray(children))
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

function selectCodeBlockFence(language: string, content: string): string {
  // 反引号 info string 禁止包含反引号，语言含反引号时改用 tilde 围栏；围栏长度严格大于正文中最长同类序列。
  const marker = language.includes('`') ? '~' : '`'
  const runs = content.match(marker === '`' ? /`+/g : /~+/g) ?? []
  const fenceLength = runs.reduce((length, run) => Math.max(length, run.length + 1), 3)
  return marker.repeat(fenceLength)
}

function renderProtectedInline(
  state: MarkdownSerializerState,
  node: ProsemirrorNode,
  fromBlockStart: boolean,
  transform: (rendered: string) => string,
): void {
  const stateLike = state as unknown as OrderedMarkMarkdownSerializerState & {
    options?: MarkdownSerializerOptionsLike
  }
  if (stateLike.options?.escapeSpecialChars === false) {
    state.renderInline(node, fromBlockStart)
    return
  }
  const start = stateLike.out.length
  state.renderInline(node, fromBlockStart)
  const rendered = stateLike.out.slice(start)
  stateLike.out = stateLike.out.slice(0, start) + transform(rendered)
}

function renderListItem(
  state: MarkdownSerializerState, node: ProsemirrorNode, continueList: boolean, layout: MarkdownListLayout,
) {
  const lineBreakStyle = getLineBreakStyle(state)
  state.write(layout.indent + layout.marker)

  if (lineBreakStyle === 'newline') {
    renderProtectedInline(state, node, true, unescapeLeadingTaskListPrefix)
  } else {
    renderProtectedInline(state, node, true, text => indentMarkdownListContinuation(formatListItemInlineMarkdown(text), layout))
  }

  if (lineBreakStyle === 'newline') {
    state.write('\\n')
  } else if (continueList) {
    // 下一项继续同一紧凑列表：公开 API 只写换行，不安排段落间空行。
    state.ensureNewLine()
  } else {
    state.closeBlock(node)
  }
}

function createRootBlockRenderer(lists: ReturnType<typeof createMarkdownListLayout>): NodeSerializer {
  return (state, node, parent, index) => {
    const child = node.firstChild
    const layout = child?.type.name === 'listItemBlock' ? lists.next(markdownListItem(child.attrs)) : undefined
    const next = index + 1 < parent.childCount ? parent.child(index + 1).firstChild : null
    const continueList = child?.type.name === 'listItemBlock' &&
      next?.type.name === 'listItemBlock' && next.attrs.separatorBefore === 'tight'
    const annotations = MarkdownAnnotationsSchema.parse(node.attrs.annotations ?? [])
    const empty = hasEmptyMarkdownAnnotationTarget(node)
    if (!layout && (!empty || annotations.length > 0)) lists.reset()
    if (empty && annotations.length > 0) {
      state.write(encodeMarkdownEmptyBlockAnnotationAnchorComment())
      state.closeBlock(node)
    } else if (child && layout) {
      renderListItem(state, child, continueList && annotations.length === 0, layout)
    } else {
      state.renderContent(node)
    }
    for (const [annotationIndex, annotation] of annotations.entries()) {
      state.ensureNewLine()
      state.write(indentMarkdownListComment(encodeMarkdownAnnotationComment(annotation), layout))
      if (continueList && annotationIndex === annotations.length - 1) state.ensureNewLine()
      else state.closeBlock(node)
    }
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

    // 默认行为：类似于段落；与后端序列化器共用行首空白与块起始符保护规则。
    renderProtectedInline(state, node, true, escapeMarkdownBlockStart)
    state.closeBlock(node)
  },
  headingBlock(state, node) {
    const lineBreakStyle = getLineBreakStyle(state)

    // 根据 level 属性生成对应数量的 '#'
    state.write(state.repeat('#', node.attrs.level) + ' ')
    // “## ”之后不再是行首，“1. 背景”这类标题不需要写成“1\\. 背景”。
    if (lineBreakStyle === 'newline') {
      state.renderInline(node, false)
    } else {
      renderProtectedInline(state, node, false, protectMarkdownLeadingWhitespace)
    }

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
    // “> ”之后保留内层 `>`（嵌套引用），仅保护行首空白与会被误判为缩进代码的四格前缀。
    if (lineBreakStyle === 'newline') {
      state.renderInline(node, false)
    } else {
      renderProtectedInline(state, node, false, protectQuoteLeadingWhitespace)
    }

    if (lineBreakStyle === 'newline') {
      state.write('\\n\\n')
    } else {
      state.closeBlock(node)
    }
  },
  htmlBlock(state, node) {
    const source = node.attrs.source
    if (typeof source !== 'string') throw new Error('HTML 块缺少源码。')
    if (getLineBreakStyle(state) === 'newline') state.write(source.replace(/\r?\n/g, '\\n') + '\\n\\n')
    else {
      state.write(source)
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
      // 标准模式：与后端 markdownJsonSerializer 一致，固定写一个结构性换行以保留代码尾部空行。
      state.write(fence + language + '\n')
      state.text(node.textContent, false)
      state.write('\n')
      state.write(fence)
      state.closeBlock(node)
    }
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
    // 单元格内所有行内节点（普通文字、行内代码、链接地址/标题、行内公式、文档引用、引用标记等）
    // 都可能写出字面 `|` 或换行；在独立子状态中序列化整格后再统一压平换行并转义 `|`，
    // 与后端 markdownJsonSerializer 保持同一条 GFM 单元格规则，且不原地修改外层 state.nodes。
    const stateLike = state as unknown as OrderedMarkMarkdownSerializerState
    const cellNodes: { [key: string]: NodeSerializer } = {
      ...(stateLike.nodes as { [key: string]: NodeSerializer }),
      hardBreak: (currentState: MarkdownSerializerState) => {
        // 在表格中，将 hardBreak 序列化为 <br> 标签
        currentState.write('<br>')
      },
    }
    const cellState = new OrderedMarkMarkdownSerializerState(
      cellNodes,
      stateLike.marks,
      { ...(stateLike.options ?? {}) },
    )
    // 单元格不是块的开头，“- ”“1. ”在这里没有列表含义，不按行首规则转义。
    cellState.renderInline(flattenCellTextNewlines(node), false)
    const flattened = cellState.out.replace(/\r\n?|\n/g, ' ')
    state.write(escapePipeTableCell(flattened))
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

// 此处只登记允许出现的 mark。语法标记由连续范围写出，修订、文字颜色和高亮只透传正文。
const marks: Record<string, MarkSerializer> = Object.fromEntries(
  [...Object.keys(MARKDOWN_INLINE_MARK_PRIORITY), 'revisionMark', 'textColor', 'textHighlight']
    .map(name => [name, { open: '', close: '' }]),
)

// 导出设置类型
export interface MarkdownExportSettings {
  /** 默认 true，结果可以无损读回。false 只用于给人看的纯文本剪贴板，不能再按 Markdown 解析。 */
  escapeSpecialChars?: boolean
  lineBreakStyle?: 'standard' | 'newline'
  labels?: MarkdownSerializerLabels
}

/**
 * 正文里字面写出的标签、实体（`<b>`、`&amp;`），以及 `prosemirror-markdown` 按 `\w` 漏转义的连续下划线中间字符
 * （`___` 会被库转成 `\__\_`，多行相逢时中间 `_` 会配对成斜体吞字）；后端序列化也转义这些字符。
 */
const LITERAL_HTML_PATTERN =
  /<(?=[!/?a-zA-Z])|&(?=(?:#\d+|#x[\da-fA-F]+|[a-zA-Z][a-zA-Z0-9]+);)|(?<=_)_(?=_|\\_)/g

// 创建具有设置的序列化器工厂函数
export function createMarkdownSerializer(settings: MarkdownExportSettings = {}) {
  const { lineBreakStyle = 'standard' } = settings

  // 修改节点序列化规则以支持设置
  const customNodes = { ...nodes }

  // 添加 hardBreak 节点的自定义序列化逻辑
  customNodes.hardBreak = (
    state: MarkdownSerializerState,
    _node: ProsemirrorNode,
    parent: ProsemirrorNode,
    index: number,
  ) => {
    if (lineBreakStyle === 'newline') {
      // "newline" 风格：写入字面量 `\n`
      state.write('\\n')
    } else {
      const siblings: MarkdownInlineHardBreakNeighbor[] = []
      parent.forEach(child => {
        if (child.type.name === 'hardBreak') siblings.push({ kind: 'hardBreak' })
        else if (child.isText) siblings.push({ kind: 'text', text: child.text ?? '' })
        else siblings.push({ kind: 'atom' })
      })
      state.write(selectMarkdownHardBreakToken(parent.type.name, siblings, index))
    }
  }

  // 转义只由 prosemirror-markdown 做一次：它只转有 Markdown 含义的字符，并处理行首的“# ”“- ”“1. ”。
  // 在这里再叠一层自写的替换会得到两层反斜杠，或漏掉行首规则，使正文在重新打开后变成标题或列表。
  customNodes.text = (state: MarkdownSerializerState, node: ProsemirrorNode) => {
    if (node.text) state.text(node.text, shouldEscapeText(state, node))
  }

  const serializerOptions = { escapeExtraCharacters: LITERAL_HTML_PATTERN }
  const serializer = new MarkdownSerializer(customNodes, marks, serializerOptions)

  function serialize(content: ProsemirrorNode, options?: unknown, lists = createMarkdownListLayout()) {
    // 使用自定义 State 子类按共享 Markdown 语法优先级序列化 marks，并传入 lineBreakStyle 等选项。
    const stateOptions = {
      ...serializerOptions,
      ...normalizeSerializeOptions(options),
      ...settings,
    }
    // 全篇和逐块 DocumentView 都在各自的投影中共享父项栈，不让导出状态跨文档泄漏。
    const state = new OrderedMarkMarkdownSerializerState({
      ...customNodes,
      rootBlock: createRootBlockRenderer(lists),
      listItemBlock(state, node) {
        renderListItem(state, node, false, lists.next(markdownListItem(node.attrs)))
      },
    }, marks, stateOptions)
    state.renderContent(content)
    return state.out
  }

  serializer.serialize = serialize
  return Object.assign(serializer, {
    serializeRootBlocks(roots: readonly ProsemirrorNode[]): string[] {
      const lists = createMarkdownListLayout()
      // 逐块渲染仍经过 rootBlock 规则，保留该块的批注，不把块间分隔写进块文本。
      return roots.map(root => serialize(root.type.schema.topNodeType.create(null, root), undefined, lists))
    },
  })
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
