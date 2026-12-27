# Conversation File Link Use Case

该 app-host use case 拥有回答中文件 locator 的元数据查询、对话图片读取、物理文件定位与用户主动打开的编排。共享 wire 合同位于
`packages/schemas/src/conversation/file-link.ts`，文件地址格式继续由 `packages/schemas/src/file-locator.ts` 拥有。

Workspace resolve 先按 `conversation_id` 读取持久化的 `project_id`，再在该项目 VFS 中精确解析 path；它不
读取正文、不按当前 Renderer 项目猜测，也不扫描相似文件。返回值只包含内部导航所需的 node identity、
node type、真实标题和 parent identity。

Conversation/Host resolve 与 reveal 复用 `file-read` 的普通文件检查。Conversation 文件必须在
work-directory admission 回调内完成 symlink 与 realpath containment 校验；Host 文件遵循操作系统 symlink
语义，但最终目标仍必须是普通文件。绝对路径只在 backend 内流转，reveal 时 admission 必须覆盖
`shell.showItemInFolder` 调用，避免目录清理与迟到 shell 操作竞态。

对话正文链接仍通过 `conversation-file-link:reveal` 定位。决策卡文件的 `conversation-file-link:open` 只接受用户当次点击或键盘激活。Preload 同步消费手势，Backend 按定位相同的规则检查普通文件，目录准入覆盖 Desktop 系统调用。Desktop 对原名和真实目标都核对扩展名，并检查执行文件头。允许的类型用默认应用打开，返回 `opened`。未知或可执行类型只定位，返回 `revealed`。结果和异常都不返回解析后的本机路径。[类型清单](../../../../electron-main/desktop-capabilities/local-file-links/README.md)只有此入口额外允许 HTML。

## 对话图片

resolve 命中对话目录里的图片时，`image` 顺带返回显示尺寸和文件版本，供回答预留位置。支持 PNG、JPEG、WebP
与 SVG：位图只读文件头
（[`inspectImageFileHeader`](../../../../shared/media/image-inspection/functions/inspectImageFileHeader.ts)），
主体损坏的位图在这里仍算能显示；`.svg` 文件另读完整内容，按内容确认是 SVG 并用 sharp 解析显示尺寸
（[`svg-inspection`](../../../../shared/media/svg-inspection/index.ts)），解析不了时为 `null`，长边小于 160 时按比例放大到
160 再返回（图标常按 24×24 书写），大于等于 160 时照原样。格式不支持、文件头或 SVG 解析失败、超出产品统一的
字节上限（位图还包括像素上限）时为 `null`。

`readImage` 是像素的唯一出口：主进程的媒体协议把 `media://load/conversation-image/` 转到
`GET /api/v1/conversation/file-images/content`（[路由](../../../../electron-main/routes/conversationFileImageRouter.ts)），
每次读取都按请求里的对话重新做目录准入（含符号链接、不越界、普通文件与字节上限），再核对内容。位图完整解码核对；
SVG 校验能解析出尺寸后原样返回 `image/svg+xml` 与原始字节，不改写、不清洗，只在 `<img>` 里显示。越权、不存在、
不是图片、超限和损坏对外是同一个 404，不返回也不记录文件名、路径和原因。

该 use case 不接纳 Workspace folder/system view，也不提供从 `linnya://`、inode、
documentId 或裸路径到 locator 的兼容转换。
