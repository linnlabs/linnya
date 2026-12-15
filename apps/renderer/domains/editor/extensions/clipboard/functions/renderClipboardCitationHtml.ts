import { DOMSerializer, type Node as ProseMirrorNode } from '@tiptap/pm/model'
import type { MarkdownSerializer } from 'prosemirror-markdown'

/**
 * Markdown 带不走的原子节点（除 Citation 外）由调用方给出自己的 HTML；`block` 表示它独占一段。
 */
export interface ClipboardAtomRenderer {
  readonly block: boolean
  render(node: ProseMirrorNode, ownerDocument: Document): Element
}

/**
 * 块复制仍输出外部应用能识别的语义 HTML，但 Citation 不能经过纯 Markdown 丢掉来源快照。
 * 占位串只由本次实际原子节点产生；不把正文里碰巧出现的 [@ref] 猜成引用。
 */
export function renderClipboardCitationHtml(
  doc: ProseMirrorNode,
  serializer: MarkdownSerializer,
  renderMarkdown: (markdown: string) => string,
  ownerDocument: Document,
  extraAtoms: Readonly<Record<string, ClipboardAtomRenderer>> = {},
): string {
  const domSerializer = DOMSerializer.fromSchema(doc.type.schema)
  const atoms: Record<string, ClipboardAtomRenderer> = {
    citationNode: {
      block: false,
      render(node) {
        const container = ownerDocument.createElement('div')
        // Markdown 已负责原节点的 marks；这里只序列化 atom，避免嵌套重复的强调标记。
        container.appendChild(domSerializer.serializeNode(node.mark([]), { document: ownerDocument }))
        const element = container.firstElementChild
        if (!element) throw new Error('[clipboard] citationNode 没有可序列化的 HTML')
        return element
      },
    },
    ...extraAtoms,
  }
  const replacements: Array<{ token: string; block: boolean; html: string }> = []
  for (const [nodeName, atom] of Object.entries(atoms)) {
    serializer.nodes[nodeName] = (state, node) => {
      const token = `LINNYAATOM${crypto.randomUUID().replace(/-/g, '')}`
      replacements.push({ token, block: atom.block, html: atom.render(node, ownerDocument).outerHTML })
      state.write(token)
      if (atom.block) state.closeBlock(node)
    }
  }
  let html = renderMarkdown(serializer.serialize(doc))
  for (const { token, block, html: atomHtml } of replacements) {
    // 独占一段的原子节点不能留在 <p> 里：块级元素放进段落会被解析器拆出空段落。
    if (block) html = html.replace(`<p>${token}</p>`, () => atomHtml)
    html = html.replace(token, () => atomHtml)
  }
  return html
}
