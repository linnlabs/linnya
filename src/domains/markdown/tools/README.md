# Markdown Domain Tools

本目录只承载需要 Markdown 文档实例语义的专属 Agent 工具。它不是 Workspace 五件套的一部分，也不处理任意 `text/markdown` 内容的通用预览。

当前包含两个专属工具：

### `markdown_create_annotations`

- Review enricher 只注入当前审阅的文档与角色元信息；
- 工具校验 Review fragment 对应的正式 Markdown 文档版本仍是最新版本，参数 `comments` 按顺序接收每条评论的段落短编号 `ref`、可选原文 `quote` 和评论内容 `comment`；
- 定位复用评论定位器，按当前正文和接受修订后的正文查找原文，原文照抄 Markdown 源文时先原样找、找不到再按 Markdown 解析后找；
- 当前文档里找不到的编号跳过不写入，`quote` 找不到或出现多次的那条改为评论整段；
- 实体创建、`confirmed` 初态、原文定位与单版本提交统一委托给 annotations feature 的 `createMarkdownAnnotations()` 用例，`meta` 与版本核对沿用审阅上下文；结果只报告逐项创建事实与需要说明的 `quote` 回退和跳过，不向 Workspace 工具层泄漏 Markdown repository。

Workspace `edit_file` / `write_file` 与本工具共用批注准备逻辑：普通 `<!-- comment -->` 创建批注；稳定 ID 的 canonical envelope 内容变化会编辑批注；段落保留而 envelope 消失会删除批注。能不能改、能不能删按[评论的统一规则](../../comments/README.md#谁能做什么)，无权的改动不保存，不能标为已解决。批注变化直接提交文档版本，只有正文差异进入 pending revisions。删除提议等待确认，实际删段后讨论转存到评论表，见 [Pending 与 Editor 提交](../README.md#pending-与-editor-提交)。只有文件工具的 Markdown 正文写入受[改动修订设置](../README.md#pending-与-editor-提交)控制，本目录的批注与表格工具都不触发自动接受。

### `write_to_table`

- 它是 `table_ai_fill` child run 的终局输出，不是 Sheet 或通用二维数据工具；
- 工具只产生经过共享 schema 接纳的 TableBlock 写入意图，并以 `terminateRun + finalAnswer` 结束当前 child；
- App Host 的 table-fill workflow 拥有 `subrun_id -> unit_id` 映射，Renderer 的 `TableFillWritePort` 负责 FIFO 写入当前 Markdown 富文档 TableBlock；
- 工具不能自行相信模型提供的 `row/col` 决定副作用目标，也不直接操作 Renderer 或数据库。

工具注册由 App Host 汇集 `markdownToolClasses`。`src/tools/workspace` 只注册 `list_files/read_file/grep/edit_file/write_file`，不得为了专属工作流重新膨胀。

普通 Markdown 格式内容只需要来源领域返回 `text/markdown`；它没有 `document_versions`、Block identity、pending revisions、annotations 或 TableBlock 编辑 session，因此不能调用本目录的工具能力。
