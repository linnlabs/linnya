# plugin_cli 工具运行时

## 职责

外部 Agent 通过 `linnya tools call plugin_cli` 运行已启用插件自己的命令，不调用 Linnya 的模型。
本 use case 是 `plugin_cli` 工具（`src/tools/commands/plugin_cli`）背后的窄端口
`PluginCliToolRuntimePort`：它在会话工作目录准入内调用
[共享执行规则](../plugin-cli-shell-bridge/README.md#共享执行规则)，不另写一套插件命令执行。

```text
linnya tools call plugin_cli
  -> conversation-control：无模型 Flow 运行（host_tool_call）
  -> ToolNode -> PluginCliTool
  -> PluginCliToolRuntimePort.invoke
  -> 会话工作目录准入 -> invokePluginCliContribution -> 插件 prepare / execute
```

## 身份与权限

- 会话、运行与工具调用身份来自本次 ToolContext，不读取 argv 或调用方自报值；invocation ID 以工具调用 ID 为前缀。
- 权限取根运行启动时冻结的 `CommandRunPermissionSnapshotV1`：`internal_data_access` 决定能否读写内部数据，
  `permission_level` 为只读时拒绝写文件或写内部数据的命令。这个入口没有审批环节；只有人能批准的规则不因外部调用方放宽。
- Host 推理固定不可用：声明 `hostInference` 的命令以 `permission_denied` 拒绝，说明改由 Linnya Agent 在 Shell 里运行。
- 执行者：按运行编号读运行登记时冻结的外部发件人（`createRunExternalSenderReader`，入口加调用方自报名称），
  经共享执行规则交给插件的 `execute` 上下文（`externalSender`）。插件用它标出改动是谁经命令行做的，例如画布的
  改动组；名称 Host 核实不了，任何权限判断都不读它。
- 改动记到谁名下：工具按 ToolContext 得出（`resolveToolWriteActor`，与文件工具同一条规则），外部命令行接纳的这次调用
  记为 external 并带运行身份，经 scope 的 `actionActor` 交给共享执行规则；插件申报写内部数据时据此登记进行动账本，
  项目概览的“最近修改”显示“名称 · CLI”。

## 输入文件

外部调用方的 `write_file` 只写 Workspace 文档，单个 argv 又限 4096 字符，插件需要读的输入文件（画布的操作批次等）
由参数 `input_files: [{name, text}]` 交来：最多 8 份 UTF-8 文本，名称只能是普通文件名。运行时在会话目录准入内、
插件 `prepare` 之前把它们写到 `inputs/<名称>`，argv 按 `conversation:/inputs/<名称>` 引用。

- 写输入文件要求运行不是只读档位，拒绝发生在写盘之前，与插件申报的访问无关。
- 同名整份替换：先写同目录临时文件再改名，插件读到的是旧文件或完整新文件；`inputs/` 若被换成链接或不是文件夹，
  不写入，按未知异常只回关联号（阶段 `write_input_files`）；核对规则与 `linnya image` 的 `assets/` 共用
  [对话工作目录的子文件夹](../../adapters/conversation-subdirectory/README.md)。
- 输入文件留在会话目录里，随会话删除；工具参数会记进事件，所以内容在工具记录里可追溯，但界面工具卡只显示命令行。
- `linnya` CLI 的 `--input-file PATH` 是它的便捷写法：读本机一份文本，按文件名填进 `input_files`。

## 会话目录与本机路径

插件在 `withAdmission` 内执行，截图、导出等写入期间会话删除流程会等它结束。插件把产物报告成
`conversation:/` 定位符；工具结果（`PluginCliToolResultDataSchema`，见 `@app/schemas`）只含插件 ID、argv、
退出码、stdout 与 stderr，不含会话目录或任何本机绝对路径，因为它会写进事件并投影到界面。
本机路径只由 conversation-control 在 `tools call` 回执的 `conversation_directory` 里给命令行调用方，
`linnya` CLI 再据此列出 `conversation_files`。界面工具卡（`apps/renderer/domains/conversation/ui/tools/pluginCli/`）按
`PluginCliToolStructuredResultSchema` 显示命令行与插件输出，不解释某个插件的报告字段。

## 失败

- 已知结果（插件不可用、权限拒绝、取消、输出超限）原样返回稳定 code 与退出码；工具把它们和插件的非 0 退出都变成工具 error。
- 未知异常经 `PluginCliToolDiagnosticPort` 在宿主日志记录关联号、阶段、身份与真实异常，工具结果只给关联号与退出码 70。

## 测试

`__tests__/pluginCliTool.integration.test.ts` 用真实插件注册表与会话目录准入覆盖：准入内执行且结果不带本机路径、
输入文件先写进 `inputs/` 且执行者名称交给插件、只读档拒绝输入文件、非法文件名与链接化的 `inputs/` 不写盘、
内部数据关闭与只读档位在 execute 前拒绝、声明推理的命令拒绝、非 0 退出与未知插件、未知异常只回关联号、取消、
参数在准入前校验。
