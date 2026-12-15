import { getMarkdown } from 'stream-markdown-parser'

/**
 * 正文渲染和估高必须用同一套解析设置，否则估出的行数与显示对不上。
 *
 * 上游默认开启标点替换：`第(c)项` 会变成 `第©项`，`a--b` 变成 `a–b`，直引号变成弯引号。
 * 回答里常有编号、命令和代码片段，改字会让内容出错，复制出来也不是原文，所以关闭。
 */
export const createConversationMarkdown = (id: string) =>
  getMarkdown(id, { markdownItOptions: { typographer: false } })
