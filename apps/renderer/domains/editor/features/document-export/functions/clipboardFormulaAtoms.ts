import type { ClipboardAtomRenderer } from '../../../extensions/clipboard/functions/renderClipboardCitationHtml'

function readLatexSource(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

/**
 * 公式经 Markdown 再转 HTML 会被吃掉反斜杠与下划线，所以单独给出 HTML：
 * 外部应用看到公式源码，粘回 Linnya 编辑器时按 data-type 还原成公式节点。
 */
export const CLIPBOARD_FORMULA_ATOMS: Readonly<Record<string, ClipboardAtomRenderer>> = {
  inlineLatex: {
    block: false,
    render(node, ownerDocument) {
      const source = readLatexSource(node.attrs.latexSource)
      const element = ownerDocument.createElement('span')
      element.dataset.type = 'inlineLatex'
      element.dataset.latexSource = source
      element.textContent = `$${source}$`
      return element
    },
  },
  latexBlock: {
    block: true,
    render(node, ownerDocument) {
      const element = ownerDocument.createElement('div')
      element.dataset.type = 'latexBlock'
      const code = ownerDocument.createElement('code')
      code.textContent = readLatexSource(node.attrs.latexSource)
      const pre = ownerDocument.createElement('pre')
      pre.append(code)
      element.append(pre)
      return element
    },
  },
}
