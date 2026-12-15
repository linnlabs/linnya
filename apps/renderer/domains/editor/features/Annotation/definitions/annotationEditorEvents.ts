import '@tiptap/core'

/**
 * 快捷键和段落菜单只拿得到 Editor 实例，通过它发出“给这段写批注”的请求，由拥有该 Editor 的
 * EditorContext 处理。请求跟着 Editor 走，不经过应用级全局变量，免得换文档后落到上一个 Editor 上。
 */
declare module '@tiptap/core' {
  interface EditorEvents {
    requestAnnotationCreate: { blockId: string }
  }
}
