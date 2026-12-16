import MarkdownIt from 'markdown-it'
import { renderMarkdownHtmlBlock } from '../../../shared/markdown-content/functions/markdownHtmlDisplay'
import type { PluginSimple, PluginWithOptions } from 'markdown-it'
import markdownItFootnote from 'markdown-it-footnote'
import markdownItIns from 'markdown-it-ins'
import markdownItMark from 'markdown-it-mark'
import markdownItSub from 'markdown-it-sub'
import markdownItSup from 'markdown-it-sup'
import markdownItTaskCheckbox from 'markdown-it-task-checkbox'
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import type { MarkdownSerializer } from 'prosemirror-markdown'
import { useLocalizationStore } from '@app/localization'

import { resolveCurrentEditorMessage } from '../../../functions/resolveCurrentEditorMessage'
import { createClipboardChartEnv, installClipboardChartFenceRule } from './renderClipboardChartFigure'
import { renderClipboardCitationHtml, type ClipboardAtomRenderer } from './renderClipboardCitationHtml'

/**
 * markdown-it 插件类型适配（根因修复）
 *
 * 根因：
 * - `markdown-it` / `@types/markdown-it` / 部分插件包内置的类型定义，可能出现“同名 MarkdownIt 类型不一致”的情况，
 *   导致 `.use(plugin)` 在 TS 层报 “No overload matches this call”。
 *
 * 处理策略：
 * - 插件在运行时本质是函数（markdown-it 的插件约定）。
 * - 我们先把插件当作 unknown，再在运行时确认其为函数后，
 *   用 `unknown` -> `PluginSimple/PluginWithOptions` 的安全收敛喂给 `.use`。
 *
 * 注意：
 * - 这里严格禁止 `as any`（项目规范），只使用 `unknown` 做类型收敛。
 */
function useMarkdownItPlugin(md: MarkdownIt, plugin: unknown): MarkdownIt {
  if (typeof plugin !== 'function') return md
  return md.use(plugin as unknown as PluginSimple)
}

function useMarkdownItPluginWithOptions(md: MarkdownIt, plugin: unknown, options: unknown): MarkdownIt {
  if (typeof plugin !== 'function') return md
  return md.use(plugin as unknown as PluginWithOptions<unknown>, options)
}

const baseMd = new MarkdownIt({
  html: false, // 剪贴板输出只允许来自 Markdown 的语义化 HTML，禁止注入原始 HTML
  breaks: false,
  linkify: true,
  typographer: true,
})

const md = useMarkdownItPluginWithOptions(
  useMarkdownItPlugin(
    useMarkdownItPlugin(
      useMarkdownItPlugin(
        useMarkdownItPlugin(
          useMarkdownItPlugin(baseMd, markdownItFootnote),
          markdownItIns,
        ),
        markdownItMark,
      ),
      markdownItSub,
    ),
    markdownItSup,
  ),
  // 任务列表：渲染为 <input type="checkbox" ...>，Notion/Word 通常能理解
  markdownItTaskCheckbox,
  { disabled: true, divWrap: false, divClass: 'md-task', idPrefix: 'md-task-' },
)

// 图表围栏在剪贴板 HTML 中渲染为 <figure>（规格 + 数据表），内部粘贴可无损还原。
installClipboardChartFenceRule(md)


/**
 * 把一篇 ProseMirror 文档渲染成给外部应用的语义 HTML（p/h/ul/table/pre…）。
 * 编辑器块复制与其他“按文档内容复制”的入口共用这一条，保证贴到外部应用的结果一致。
 */
export function renderClipboardDocumentHtml(
  doc: ProseMirrorNode,
  serializer: MarkdownSerializer,
  ownerDocument: Document,
  extraAtoms?: Readonly<Record<string, ClipboardAtomRenderer>>,
): string {
  const chartEnv = createClipboardChartEnv({
    ownerDocument,
    locale: useLocalizationStore().currentLocale,
    labels: {
      category: resolveCurrentEditorMessage('editor.chart.table.category'),
      series: resolveCurrentEditorMessage('editor.chart.table.series'),
      value: resolveCurrentEditorMessage('editor.chart.table.value'),
      share: resolveCurrentEditorMessage('editor.chart.table.share'),
      dimension: resolveCurrentEditorMessage('editor.chart.table.dimension'),
      pointLabel: resolveCurrentEditorMessage('editor.chart.table.pointLabel'),
    },
  })
  return renderClipboardCitationHtml(
    doc,
    serializer,
    value => md.render(value, chartEnv),
    ownerDocument,
    {
      ...extraAtoms,
      htmlBlock: {
        block: true,
        render: (node, owner) => renderMarkdownHtmlBlock(node.attrs.source, 'workspace', owner),
      },
    },
  )
}
