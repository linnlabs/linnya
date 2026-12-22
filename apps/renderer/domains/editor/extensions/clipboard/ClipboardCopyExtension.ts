/**
 * ClipboardCopyExtension.ts
 *
 * 目标（中文）：
 * - 修复“从 Linnya 复制到 Notion/其他富文本应用变成纯文本”的根因。
 * - 根因：我们的节点 HTML 结构以自定义 div/data-* 为主，外部应用（如 Notion）往往不会按富文本解析；
 *   即便剪贴板里有 text/html，它也可能选择 text/plain 分支，从而丢失格式。
 *
 * 方案（根因级）：
 * - 当复制/剪切的 Slice 顶层包含 rootBlock 时，说明用户在复制“块结构内容”；
 * - 此时用 prosemirror-markdown 的 markdownSerializer 生成 Markdown；
 * - 再用 markdown-it 将 Markdown 渲染成“语义化 HTML”（p/h1/ul/ol/li/blockquote/pre...），写入剪贴板的 text/html；
 * - 同时写入 text/markdown（若外部应用支持）与 text/plain（保持现有行为：块复制时 plain 即 Markdown）。
 * - 额外包一层 data-linnya-copy-scope 标记，供我们内部的粘贴清洗逻辑识别“内部富复制来源”。
 *
 * 对外与对内分开（用户 2026-12-06 确认的规则）：
 * - text/plain、text/markdown、text/html 是给外部应用的：待审修订按接受后的文字，图片写成本机文件路径，
 *   批注不带。由 external-markdown 的同一投影生成，与“Markdown 原文”弹窗看到的一致。
 * - Linnya 内部粘贴读 INTERNAL_SLICE_MIME 里的原样内容（接受后的根块，保留图片与批注）。
 *
 * 注意：
 * - 只在选区内容本身能组成一篇文档时接管（跨块拖选、整块、块内一段文字都是：它们带着外层根块）。
 *   表格单元格选区不能，交回 ProseMirror 默认逻辑，只在其中带修订标记时先剥掉删除的字。
 */
import { Extension, type Editor } from '@tiptap/core'
import { NodeSelection, Plugin, PluginKey, type Selection } from '@tiptap/pm/state'
import { Fragment, Slice, type Node as ProseMirrorNode } from '@tiptap/pm/model'
import type { EditorView } from '@tiptap/pm/view'

import { resolveCurrentEditorMessage } from '../../functions/resolveCurrentEditorMessage'
import { withDecidedAnnotationQuotes } from '../../features/Annotation/runtime'
import { acceptRevisionMarksInSlice } from '../../features/Revision/runtime'
import { collectImageSources, ensureImageFiles, readExternalMarkdown, sliceRoots } from '../../features/external-markdown'
import { INTERNAL_SLICE_MIME, type InternalSlicePayload } from './definitions/internalClipboard'
import { deriveCitations, getBibliographyStyleId } from '../../features/citation/render/citationDerivation'
import { renderClipboardDocumentHtml } from './functions/renderClipboardDocumentHtml'

/**
 * 只有选区内容本身能组成一篇文档时才接管：跨块拖选、选中整块、块内一段文字（切片带着开口的根块）。
 * 表格单元格选区（顶层是表格行）不能，交回 ProseMirror 默认逻辑。
 */
function sliceIsDocumentContent(view: EditorView, slice: Slice): boolean {
  return slice.content.childCount > 0 && view.state.schema.topNodeType.validContent(slice.content)
}

/** 选中整张图片、整个图表这类块时选区落在根块里面；按整个根块复制，外部才能得到这一块的 Markdown。 */
function readCopySlice(selection: Selection): Slice {
  if (selection instanceof NodeSelection && selection.$from.parent.type.name === 'rootBlock') {
    return new Slice(Fragment.from(selection.$from.parent), 0, 0)
  }
  return selection.content()
}

function sliceContainsNodeType(slice: Slice, nodeTypeName: string): boolean {
  let found = false
  slice.content.descendants(node => {
    if (node.type.name === nodeTypeName) {
      found = true
      return false
    }
    return true
  })
  return found
}

/**
 * 内部原样内容沿用原选区的开口：首尾根块被整块去掉（整块待删）时，新的首尾是完整块，不再开口，
 * 否则粘贴会把它并进目标段落。
 */
function buildInternalPayload(slice: Slice, accepted: readonly ProseMirrorNode[]): InternalSlicePayload {
  const roots = sliceRoots(slice)
  const sameStart = accepted[0]?.attrs.id === roots[0]?.attrs.id
  const sameEnd = accepted[accepted.length - 1]?.attrs.id === roots[roots.length - 1]?.attrs.id
  const internal = new Slice(Fragment.fromArray([...accepted]), sameStart ? slice.openStart : 0, sameEnd ? slice.openEnd : 0)
  return { version: 1, slice: internal.toJSON() }
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function formatBibliographyEntryText(entry: ReturnType<typeof deriveCitations>['entries'][number]): string {
  /**
   * 中文说明（根因）：
   * - 之前这里用 `parts.join(' ')` 简单拼接字段，导致对外复制的参考文献缺少
   *   “. / ,” 等分隔标点，看起来像“信息糊成一团”。
   * - 这里改为对齐编辑器内的 Bibliography 视觉规则（见 CitationBibliographyView.vue）：
   *   - 作者后加 “.”；
   *   - 容器标题前加 “. ”；
   *   - 年份/日期前加 “, ”（无论是否有容器标题）；
   */
  const parts: string[] = []

  // 作者：与 UI 保持一致（1人/2人/多作者）
  if (Array.isArray(entry.authors) && entry.authors.length > 0) {
    if (entry.authors.length === 1) parts.push(`${entry.authors[0]}.`)
    else if (entry.authors.length === 2) parts.push(`${entry.authors[0]} & ${entry.authors[1]}.`)
    else parts.push(`${entry.authors[0]} 等.`)
  }

  // 标题（必选展示）
  if (entry.title) {
    parts.push(entry.title)
  }

  // 容器标题：前置 ". "
  if (entry.containerTitle) {
    parts.push(`. ${entry.containerTitle}`)
  }

  // 年份/日期：只提取年份（与 UI 保持一致），前置 ", "
  if (entry.date) {
    const yearMatch = entry.date.match(/\d{4}/)
    const yearOrDate = yearMatch ? yearMatch[0] : entry.date
    parts.push(`, ${yearOrDate}`)
  }

  // 用空格拼接段落，但标点由上面显式生成
  return parts.join(' ').trim()
}

function buildBibliographyHtml(view: EditorView): string {
  const styleId = getBibliographyStyleId(view.state.doc)
  const derivation = deriveCitations(view.state.doc, styleId)
  const entries = derivation.entries

  /**
   * 参考文献 HTML（用于复制到外部应用）
   *
   * 根因说明（中文）：
   * - 外部应用（Notion/Word 等）会把 `<ol><li>` 自动渲染成“1. 2. 3.”；
   * - numeric 风格本身又需要展示 `[1] [2] ...`，因此若用 `<ol>` 会出现 “1. [1] …” 的重复编号，不合理。
   *
   * 解决策略（根因级）：
   * - 不使用 `<ol>` / `<ul>`，改为一条条 `<p>`，让外部应用不会额外加序号；
   * - 参考文献标题由 Markdown 序列化的 `bibliographyBlock` 产出，这里不重复输出标题，只输出条目内容。
  */
  if (!Array.isArray(entries) || entries.length === 0) {
    const emptyText = resolveCurrentEditorMessage('editor.citation.bibliography.empty')
    return `<div data-linnya-bibliography="1"><p>${escapeHtml(emptyText)}</p></div>`
  }

  const paragraphsHtml = entries
    .map(entry => {
      const prefix = styleId === 'numeric' ? `[${entry.numericIndex}] ` : ''
      const mainText = `${prefix}${formatBibliographyEntryText(entry)}`.trim()
      const urlHtml =
        entry.url && typeof entry.url === 'string'
          ? `. <a href="${escapeHtml(entry.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(entry.url)}</a>`
          : ''
      return `<p>${escapeHtml(mainText)}${urlHtml}</p>`
    })
    .join('')

  return `<div data-linnya-bibliography="1">${paragraphsHtml}</div>`
}

function writeAcceptedInlineCopy(view: EditorView, clipboardData: DataTransfer, slice: Slice): boolean {
  const accepted = acceptRevisionMarksInSlice(slice)
  if (!accepted) return false
  const { dom, text } = view.serializeForClipboard(accepted)
  clipboardData.setData('text/html', dom.innerHTML)
  clipboardData.setData('text/plain', text)
  return true
}

function handleCopyLikeEvent(editor: Editor, view: EditorView, event: Event, isCut: boolean): boolean {
  // 只处理真正的 ClipboardEvent
  if (!(event instanceof ClipboardEvent)) return false
  const clipboardData = event.clipboardData
  if (!clipboardData) return false

  const selection = view.state.selection
  if (selection.empty) return false

  const slice = readCopySlice(selection)
  if (!sliceIsDocumentContent(view, slice)) {
    // 表格单元格选区：只在带修订标记时接管，删掉的字不进剪贴板；其余交给默认逻辑。
    if (!writeAcceptedInlineCopy(view, clipboardData, slice)) return false
  } else {
    const projection = readExternalMarkdown(editor, slice)
    // bibliograhyBlock 是 atom NodeView，内容来自 plugin state，不在 doc 内；
    // 因此这里需要在 copy 时主动生成一份“可粘贴到外部”的参考文献 HTML。
    const bibliographyHtml = sliceContainsNodeType(slice, 'bibliographyBlock') ? buildBibliographyHtml(view) : ''
    // 内部富复制标记：供表格粘贴清洗器识别内部来源，避免误删表格外正文
    clipboardData.setData('text/html', `<div data-linnya-copy-scope="1">${renderClipboardDocumentHtml(projection.doc, projection.createHtmlSourceSerializer(), view.dom.ownerDocument)}${bibliographyHtml}</div>`)
    clipboardData.setData('text/plain', projection.markdown)
    // 非标准，但不少应用会读取
    clipboardData.setData('text/markdown', projection.markdown)
    // 正文改过但还没保存时，批注存着的原文是旧的；带走现在的，粘贴后才找得到那几个字。
    const copied = view.state.schema.topNodeType.create(null, projection.acceptedRoots)
    const current = withDecidedAnnotationQuotes(editor, copied, copied)
    clipboardData.setData(INTERNAL_SLICE_MIME, JSON.stringify(buildInternalPayload(slice, current.content.content)))
  }

  event.preventDefault()

  if (isCut) {
    // cut 需要删除选区内容
    view.dispatch(view.state.tr.deleteSelection().scrollIntoView())
  }

  return true
}

/** 选区里出现图片时先问好本机路径，复制时同步读缓存（见 imageFileCache）。 */
function prefetchSelectionImageFiles(editor: Editor, view: EditorView): void {
  const { from, to, empty } = view.state.selection
  if (empty) return
  const roots: ProseMirrorNode[] = []
  view.state.doc.nodesBetween(from, to, node => {
    if (node.type.name !== 'rootBlock') return true
    roots.push(node)
    return false
  })
  const sources = collectImageSources(roots)
  if (sources.length === 0) return
  void ensureImageFiles(editor, sources).catch((error: unknown) => {
    console.error('[ClipboardCopyExtension] 查询图片本机路径失败，复制时这些图片不会写出', { sources, error })
  })
}

export const ClipboardCopyExtension = Extension.create({
  name: 'clipboardCopyExtension',

  addProseMirrorPlugins() {
    const editor = this.editor
    return [
      new Plugin({
        key: new PluginKey('clipboardCopyExtension'),
        view: () => ({
          update: (view, previous) => {
            if (!view.state.selection.eq(previous.selection)) prefetchSelectionImageFiles(editor, view)
          },
        }),
        props: {
          handleDOMEvents: {
            copy: (view, event) => handleCopyLikeEvent(editor, view, event, false),
            cut: (view, event) => handleCopyLikeEvent(editor, view, event, true),
          },
        },
      }),
    ]
  },
})

export default ClipboardCopyExtension
