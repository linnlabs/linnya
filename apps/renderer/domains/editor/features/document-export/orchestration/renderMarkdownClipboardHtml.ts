import {
  projectAdmissibleMarkdownBlocks,
  projectAvailableMarkdownImages,
} from '@linnya/markdown-document-core/block-event-admission'
import type { CitationHydrationData } from '@/shared/utils/citationHydration'
import { createMarkdownSerializer } from '@/shared/utils/markdownSerializer'
import { renderClipboardDocumentHtml } from '../../../extensions/clipboard/functions/renderClipboardDocumentHtml'
import { importMarkdownToDocJson } from '../../../services/markdownConversion'
import { CLIPBOARD_FORMULA_ATOMS } from '../functions/clipboardFormulaAtoms'
import { getMarkdownDocumentExportSchema } from '../functions/markdownDocumentExportSchema'

/**
 * 按 Markdown 源内容生成富剪贴板 HTML：先走与“导入成文档”同一条解析链，再用编辑器的复制渲染。
 * 不需要打开任何文档，也不读任何已渲染的界面，所以复制结果里不会混进界面控件的文字。
 *
 * 写错的图表等不合格的块按原文复制成代码块，不拖累整次复制。
 * 图片不进富文本：对话目录里的文件在别的软件里打不开，换成说明文字；网络图片换成链接，由收到的人自己打开。
 */
export async function renderMarkdownClipboardHtml(params: {
  readonly markdown: string
  /** 已接纳的引用来源快照；把正文里的 `[@ref]` 变成带完整来源的引用节点。 */
  readonly citationHydration?: Readonly<Record<string, CitationHydrationData>>
  readonly generateCitationId?: () => string
}): Promise<string> {
  const schema = await getMarkdownDocumentExportSchema()
  const imported = await importMarkdownToDocJson({
    ...params,
    schema,
    projectBlockEvents: events =>
      projectAvailableMarkdownImages(projectAdmissibleMarkdownBlocks(events), new Set()).events,
  })
  if (!imported.docJson) throw new Error('[clipboard] Markdown 内容解析结果为空')
  const doc = schema.nodeFromJSON(imported.docJson)
  doc.check()
  // 这份 Markdown 马上要再解析成 HTML，必须转义：不转义时，正文里字面的 *、行首的“1.”会变成真的格式。
  const serializer = createMarkdownSerializer()
  return renderClipboardDocumentHtml(doc, serializer, document, CLIPBOARD_FORMULA_ATOMS)
}
