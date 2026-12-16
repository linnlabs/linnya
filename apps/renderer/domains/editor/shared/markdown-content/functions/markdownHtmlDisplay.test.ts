// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { renderMarkdownHtmlBlock } from './markdownHtmlDisplay'
import { openExternalUrl } from '@/shared/utils/openExternalUrl'

vi.mock('@/shared/utils/openExternalUrl', () => ({ openExternalUrl: vi.fn() }))

it('保留排版和折叠，隔离页面样式、表单与远程资源，链接交给应用', () => {
  const source = `<div id="app" class="toolbar" data-id="app"><style>body{opacity:0}</style>
    <form><input autofocus><button>发送</button></form><iframe src="https://example.org"></iframe>
    <details open><summary>说明</summary><table><tr><td colspan="2" rowspan="3" width="20"
    style="text-align:center;position:fixed;background:url(https://example.org)">内容</td></tr></table></details>
    <a href="https://example.org/" target="_blank"><b>链接</b></a><a href="javascript:void(0)">非网页</a>
    <img alt="替代" src="https://example.org/image" srcset="https://example.org/image2 2x">
    <video poster="https://example.org/poster"><source src="https://example.org/video"></video></div>`
  for (const mode of ['workspace', 'file'] as const) {
    const dom = renderMarkdownHtmlBlock(source, mode, document)
    expect(dom.querySelector('style,form,input,button,iframe,video,source,[srcset],[id],.toolbar,[data-id],[target]')).toBeNull()
    expect(dom.querySelector('details[open] td[colspan="2"][rowspan="3"][width="20"]')?.textContent).toBe('内容')
    expect(dom.querySelector('td')?.style.textAlign).toBe('center')
    expect(dom.innerHTML).not.toMatch(/fixed|background|javascript/)
    expect(dom.querySelectorAll('a[href]')).toHaveLength(1)
    const click = new MouseEvent('click', { bubbles: true, cancelable: true })
    dom.querySelector('b')?.dispatchEvent(click)
    expect(click.defaultPrevented).toBe(true)
    expect(openExternalUrl).toHaveBeenCalledWith('https://example.org/')
    expect(dom.querySelector('[src]')).toBeNull()
    const placeholder = dom.querySelector<HTMLElement>('[role=link]')
    expect(placeholder?.textContent).toBe('替代')
    placeholder?.click()
    expect(openExternalUrl).toHaveBeenCalledWith('https://example.org/image')
  }
})

it('协议相对图片进入浏览器，内嵌图片保留，徽章只有一层链接', () => {
  const src = 'data:image/png;base64,iVBORw0KGgo='
  for (const mode of ['workspace', 'file'] as const) {
    const dom = renderMarkdownHtmlBlock(`<img src="${src}"><img src="//example.org/x" alt="示例">
      <a href="https://example.org/docs"><img alt="文档" src="https://example.org/badge"></a>`, mode, document)
    expect(Array.from(dom.querySelectorAll('img'), image => image.src)).toEqual([src])
    dom.querySelector<HTMLElement>('[role=link]')?.click()
    expect(openExternalUrl).toHaveBeenCalledWith('https://example.org/x')
    expect(dom.querySelector('a')?.textContent).toBe('文档')
    expect(dom.querySelector('a [role=link]')).toBeNull()
  }
})
