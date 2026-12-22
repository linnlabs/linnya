import '@tiptap/core'
import type { DocumentCommentQuote } from '@app/schemas'

/**
 * 快捷键、段落菜单和选中工具条只拿得到 Editor 实例，通过它发出“在这里写批注”的请求，由拥有该 Editor 的
 * EditorContext 处理。请求跟着 Editor 走，不经过应用级全局变量，免得换文档后落到上一个 Editor 上。
 *
 * 正文上的批注标记由编辑器插件画，点击和悬停同样经过这里交给界面；空数组表示点到、移到了没有标记的地方。
 */
declare module '@tiptap/core' {
  interface EditorEvents {
    requestAnnotationCreate: { blockId: string; quote?: DocumentCommentQuote }
    annotationMarkOpen: { annotationIds: readonly string[] }
    annotationMarkHover: { annotationIds: readonly string[] }
  }
}
