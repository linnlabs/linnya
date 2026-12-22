# Conversation Resource Link

本 feature 只负责 Conversation 回答中标准 Markdown 文件链接的识别、展示状态和窄 port。它接纳
`workspace:`、`conversation:`、`file:` 三类 canonical locator，不解析裸路径，也不承担 Web 外链、Citation、
`#ref` 或插件内部元素引用。

`functions/` 负责把统一 Markdown parser 给出的 href 规范化一次，并投影物理文件标题与后缀；`ui/` 只消费
消息所属的不可变 conversation scope 和公开 port。Workspace、文件系统、Electron IPC 与插件 registry 的
跨域编排位于 `apps/renderer/app/workflows/conversation-resource-link/`，不得反向塞进 Conversation domain。

Workspace 的 authored label 只在解析中使用，ready 后展示 owner 真实标题和 registry 图标。Conversation 与
Host 没有业务标题，展示 authored title 和 locator 后缀。组件不永久缓存 missing；目标移动、改名或删除后，
重新挂载会按旧 path 得到明确失效状态。

物理文件标题末尾若已包含 locator 的同一后缀，拆分到统一的后缀展示槽并保留大小写；没有 authored title
时，basename 也按相同规则拆分，确保后缀样式不取决于 Markdown 链接文本的写法。
后缀仍属于文件名，与标题保持同一颜色和字号；解析中、不可用等状态说明单独展示并弱化。

业务测试覆盖 href 编码边界、标题投影、Workspace 显式导航身份和物理文件 reveal DTO；图片的四种位置、退回链接、流式与估高在
[Markdown 图片用例](../../ui/message/components/stream/ConversationMarkdownRenderer.images.integration.test.ts)。真实 preload、IPC、
Electron shell 与 Workspace 打开链由 `pnpm run test:conversation-resource-link:electron` 验证。

`ConversationResourceLinkNode` 通过公开 index 供工具卡复用已保存产物链接。它仍按消息所属
conversation scope 解析和打开 locator；调用方不自行读取 Workspace store 或猜文档身份。

回答里用图片语法写的 `workspace:`、`file:` 地址显示成文件链接，`conversation:` 地址由 `ConversationFileImageNode` 显示成图片；
外层已有链接的除外。判断在 [`projectMarkdownImage`](../../functions/projectMarkdownImage.ts)。

对话图片：

- 支持 PNG、JPEG、WebP 与 SVG；能否显示、尺寸和文件版本都来自同一次文件解析（ready 结果的 `image`），图片组件把这份解析结果交给文件链接，不重复请求；
- 回答里的这些图片只在 `<img>` 和共享预览的 `<img>` 里显示，不插入页面 DOM，也不按扩展名或媒体类型另作分支；
- 文件不在、格式不支持、超限或内容读不出来时显示原来的文件链接。内容读不出来的那个版本记下来不再重试，文件换过才再试；
- 图片地址由 Preload 的 `buildConversationImageUrl` 构造，只含对话编号和 locator；后端每次读取都重新准入，
  见 [File Link Use Case](../../../../../../src/app-hosts/linnya/application/file-link/README.md)；
- 文件版本放在地址片段里，不发给后端。同一页面里浏览器按完整地址复用已加载的图片，不看缓存头；没有版本，
  同名覆盖后重新打开对话仍是旧图；有版本，来回滚动直接复用，换过的文件会重新读取；
- 单击或键盘激活打开共享的 `ImagePreviewModal`。尺寸规则与页面内存见
  [虚拟化规范 §4](../../docs/conversation-virtualization.md#4-媒体管线)。

正文链接传 `href`，按 Markdown 规则还原转义后校验；工具卡传 `locator`，是工具结果里的原样地址，不解码。
`workspace:` 与 `conversation:` 没有查询和片段，`#`、`?` 是名称里的普通字符；`file:` 仍按 URL 规则校验。
