import DOMPurify from 'dompurify'
import { createRemoteImagePlaceholder, remoteImageUrl } from '@/shared/utils/remoteImage'
import { resolveCurrentEditorMessage } from '../../../functions/resolveCurrentEditorMessage'
import { openExternalUrl } from '@/shared/utils/openExternalUrl'

import './markdownHtmlDisplay.css'

const tags = [
  'a', 'abbr', 'article', 'aside', 'b', 'blockquote', 'br', 'caption', 'center', 'cite', 'code',
  'col', 'colgroup', 'dd', 'del', 'details', 'dfn', 'div', 'dl', 'dt', 'em', 'figcaption', 'figure',
  'footer', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'header', 'hr', 'i', 'img', 'ins', 'kbd', 'li',
  'main', 'mark', 'nav', 'ol', 'p', 'pre', 'q', 'rp', 'rt', 'ruby', 's', 'samp', 'section', 'small',
  'span', 'strong', 'sub', 'summary', 'sup', 'table', 'tbody', 'td', 'tfoot', 'th', 'thead', 'time',
  'tr', 'u', 'ul', 'var', 'wbr',
]
const attributes = [
  'align', 'alt', 'colspan', 'dir', 'height', 'href', 'lang', 'open', 'rowspan', 'scope', 'span',
  'start', 'style', 'title', 'valign', 'width',
]

function createDisplayPurifier() {
  // 独立实例避免改变应用内其他 DOMPurify 调用的规则。只从浏览器已解析的 CSS 中取排版值。
  const purifier = DOMPurify(window)
  purifier.addHook('uponSanitizeAttribute', (element, data) => {
    if (data.attrName === 'href') data.keepAttr = element.localName === 'a' && /^https?:\/\//i.test(data.attrValue)
    if (data.attrName === 'src') data.keepAttr = element.localName === 'img'
    if (data.attrName !== 'style') return
    const style = document.createElement('span').style
    style.cssText = data.attrValue
    const allowed = document.createElement('span').style
    if (/^(left|right|center|justify|start|end)$/.test(style.textAlign)) allowed.textAlign = style.textAlign
    if (/^(top|middle|bottom|baseline)$/.test(style.verticalAlign)) allowed.verticalAlign = style.verticalAlign
    for (const key of ['width', 'height', 'maxWidth'] as const) {
      if (/^\d+(?:\.\d+)?(?:px|%|em|rem)$/.test(style[key])) allowed[key] = style[key]
    }
    data.attrValue = allowed.cssText
    data.keepAttr = data.attrValue.length > 0
  })
  return purifier
}

let purifier: ReturnType<typeof createDisplayPurifier> | undefined

/** 只生成展示片段。原始标签、属性和空白一律从节点的 source 读写。 */
export function sanitizeMarkdownHtml(source: string, mode: 'workspace' | 'file'): DocumentFragment {
  purifier ??= createDisplayPurifier()
  const fragment = purifier.sanitize(source, {
    ALLOWED_TAGS: tags,
    ALLOWED_ATTR: [...attributes, 'src'],
    ALLOW_DATA_ATTR: false,
    ALLOW_ARIA_ATTR: false,
    RETURN_DOM_FRAGMENT: true,
  })
  // DOMPurify 无法建立安全文档时返回 null，显示空片段，禁止回退到原始 HTML。
  if (!fragment) return document.createDocumentFragment()
  // 进入页面前替换，图片、srcset、视频、背景都没有发起请求的机会。
  for (const image of fragment.querySelectorAll('img')) {
    const src = image.getAttribute('src')
    const url = remoteImageUrl(src)
    if (url) {
      const label = image.alt.trim() || resolveCurrentEditorMessage('editor.image.remote')
      // 有外层链接时沿用原链接，不嵌套两个可聚焦的链接。
      image.replaceWith(image.closest('a[href]') ? label : createRemoteImagePlaceholder(document, url, label))
    } else if (!src || (mode === 'workspace' && !/^data:image\//i.test(src))) {
      // 工作区 HTML 不解析相对文件路径；内嵌图片不需要访问网络。
      image.replaceWith(image.alt)
    }
  }
  return fragment
}

function followExternalLink(event: MouseEvent) {
  const link = event.target instanceof Element ? event.target.closest('a[href]') : null
  if (!(link instanceof HTMLAnchorElement)) return
  event.preventDefault()
  event.stopPropagation()
  if (event.button === 0 || event.button === 1) void openExternalUrl(link.href)
}

/** 平铺根块保留 Markdown 容器前缀；仅在显示副本中去掉它们，不动块内的 `>` 或列表文字。 */
function displaySource(source: string): string {
  const prefix = /^(?:[ \t]*(?:>[ \t]?|(?:[-+*]|\d{1,9}[.)])[ \t]+))+(?=[ \t]*<)/.exec(source)?.[0]
  if (!prefix) return source
  const quotes = prefix.split('>').length - 1
  return source.slice(prefix.length).split('\n').map((line, index) => {
    if (!index) return line
    for (let i = 0; i < quotes; i++) line = line.replace(/^[ \t]*>[ \t]?/, '')
    return line
  }).join('\n')
}

export function renderMarkdownHtmlBlock(source: string, mode: 'workspace' | 'file', owner: Document): HTMLElement {
  const dom = owner.createElement('div')
  dom.className = mode === 'file' ? 'markdown-file-html' : 'markdown-workspace-html'
  dom.contentEditable = 'false'
  // ProseMirror 保留普通段落换行，HTML 自己负责让 pre 等元素保留空白。
  dom.style.whiteSpace = 'normal'
  dom.style.contain = 'layout paint style'
  dom.style.overflow = 'auto'
  dom.append(sanitizeMarkdownHtml(mode === 'workspace' ? displaySource(source) : source, mode))
  // 文字被移除后，图片、分隔线和折叠控件仍有可见的原生呈现。
  if (!dom.textContent.trim() && !dom.querySelector('img,hr,details,td,th')) {
    const empty = owner.createElement('span')
    empty.className = 'html-block-empty'
    empty.textContent = resolveCurrentEditorMessage('editor.htmlBlock.empty')
    dom.replaceChildren(empty)
  }
  dom.addEventListener('click', followExternalLink)
  dom.addEventListener('auxclick', followExternalLink)
  return dom
}
