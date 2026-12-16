import { watch } from 'vue'
import { createRemoteImagePlaceholder } from '@/shared/utils/remoteImage'
import { resolveCurrentEditorMessage } from '../../../functions/resolveCurrentEditorMessage'

/** 已在链接里的图片只替换文字，避免嵌套两个可聚焦的链接。 */
export function markdownImagePlaceholder(url: string, alt: string | null, insideLink = false) {
  const text = alt?.trim() || resolveCurrentEditorMessage('editor.image.remote')
  const element = insideLink ? document.createElement('span') : createRemoteImagePlaceholder(document, url, text)
  if (insideLink) element.textContent = text
  if (!alt?.trim()) element.classList.add('remote-image-default-label')
  return element
}

/** 原生 NodeView 不随 Vue 切换语言。仅更新应用生成的文字，保留展开、滚动和用户自己的 alt。 */
export function watchMarkdownPlaceholders(dom: HTMLElement) {
  const empty = dom.querySelector('.html-block-empty')
  const images = dom.matches('.remote-image-default-label') ? [dom] : dom.querySelectorAll('.remote-image-default-label')
  if (empty) return watch(() => resolveCurrentEditorMessage('editor.htmlBlock.empty'), text => { empty.textContent = text })
  if (images.length) return watch(() => resolveCurrentEditorMessage('editor.image.remote'), text => {
    for (const image of images) image.textContent = text
  })
}
