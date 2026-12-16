import { openExternalUrl } from './openExternalUrl'

/** 只判断图片本身的地址，不把相对文件名、受管资源或 data URL 解析到当前页面的网络地址上。 */
export function remoteImageUrl(source: string | null): string | null {
  if (!source) return null
  // 与浏览器 URL 解析一致，忽略换行、制表符，识别协议相对地址的反斜线写法。
  const value = source.trim().replace(/[\t\r\n]/g, '')
  const address = /^[/\\]{2}/.test(value) ? `https:${value}` : value
  if (!/^https?:/i.test(address) || !URL.canParse(address)) return null
  return new URL(address).href
}

/** 只生成显示副本。地址留在点击处理器中，打印或序列化 DOM 不会带出可加载的图片。 */
export function createRemoteImagePlaceholder(owner: Document, url: string, label: string): HTMLElement {
  const link = owner.createElement('span')
  link.textContent = label
  link.setAttribute('role', 'link')
  link.tabIndex = 0
  link.className = 'remote-image-placeholder'
  const open = (event: Event) => {
    event.preventDefault()
    event.stopPropagation()
    void openExternalUrl(url)
  }
  link.addEventListener('click', open)
  link.addEventListener('auxclick', event => { if (event.button === 1) open(event) })
  link.addEventListener('keydown', event => { if (event.key === 'Enter') open(event) })
  return link
}
