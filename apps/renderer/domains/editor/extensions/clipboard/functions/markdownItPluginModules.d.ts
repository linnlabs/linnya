/**
 * 剪贴板 HTML 渲染用到的 markdown-it 插件不自带类型声明，这里给出最小声明。
 *
 * 为什么放在这里：这些声明原来借住在仓内的对话解析器副本里，剪贴板渲染一直隐式依赖它；
 * 副本换成上游 npm 包后，声明回到真正的使用者旁边，免得再被别的模块的增删连带弄丢。
 * 插件按 markdown-it 约定都是函数；任务列表插件额外接收选项，选项字段以调用处为准。
 */

declare module 'markdown-it-footnote' {
  const plugin: import('markdown-it').PluginSimple
  export default plugin
}

declare module 'markdown-it-ins' {
  const plugin: import('markdown-it').PluginSimple
  export default plugin
}

declare module 'markdown-it-mark' {
  const plugin: import('markdown-it').PluginSimple
  export default plugin
}

declare module 'markdown-it-sub' {
  const plugin: import('markdown-it').PluginSimple
  export default plugin
}

declare module 'markdown-it-sup' {
  const plugin: import('markdown-it').PluginSimple
  export default plugin
}

declare module 'markdown-it-task-checkbox' {
  interface TaskCheckboxOptions {
    disabled?: boolean
    divWrap?: boolean
    divClass?: string
    idPrefix?: string
  }
  const plugin: import('markdown-it').PluginWithOptions<TaskCheckboxOptions>
  export default plugin
}
