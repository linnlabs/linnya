import type { CitationHydrationData } from '@/shared/utils/citationHydration'
import { createMarkdownSerializer } from '@/shared/utils/markdownSerializer'
import { renderClipboardDocumentHtml } from '../../../extensions/clipboard/functions/renderClipboardDocumentHtml'
import { importMarkdownToDocJson } from '../../../services/markdownConversion'
import { CLIPBOARD_FORMULA_ATOMS } from '../functions/clipboardFormulaAtoms'
import { getMarkdownDocumentExportSchema } from '../functions/markdownDocumentExportSchema'

/**
 * 按 Markdown 源内容生成富剪贴板 HTML：先走与“导入成文档”同一条解析链，再用编辑器的复制渲染。
 * 不需要打开任何文档，也不读任何已渲染的界面，所以复制结果里不会混进界面控件的文字。
 */
export async function renderMarkdownClipboardHtml(params: {
  readonly markdown: string
  /** 已接纳的引用来源快照；把正文里的 `[@ref]` 变成带完整来源的引用节点。 */
  readonly citationHydration?: Readonly<Record<string, CitationHydrationData>>
  readonly generateCitationId?: () => string
}): Promise<string> {
  const schema = await getMarkdownDocumentExportSchema()
  const imported = await importMarkdownToDocJson({ ...params, schema })
  if (!imported.docJson) throw new Error('[clipboard] Markdown 内容解析结果为空')
  const doc = schema.nodeFromJSON(imported.docJson)
  doc.check()
  // 与编辑器块复制同一设置：转义交给 prosemirror-markdown 做一次，再叠加导出用的转义会多出反斜杠。
  const serializer = createMarkdownSerializer({ escapeSpecialChars: false })
  return renderClipboardDocumentHtml(doc, serializer, document, CLIPBOARD_FORMULA_ATOMS)
}
