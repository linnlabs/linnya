# 外部终端运行 linnya 命令

## 职责

Linnya 之外的 Agent 和脚本在终端里运行 `linnya history …`、`linnya base …` 这类命令，写法和对话里的 Agent 相同，
只多一个 `--project ID`。本 use case 是这个入口的执行端口 `LinnyaCommandRuntimePort`：命令归谁、怎么执行用
[共享执行规则](../plugin-cli-shell-bridge/README.md#共享执行规则)，不另写一套，也不调用 Linnya 的模型。

```text
终端 linnya <命令或插件> … --project ID
  -> conversation-control 的 commands 请求（只有 argv）
  -> check：帮助、写错的参数、不能从外面运行的命令，当场给出结果，不建对话
  -> 要读本机文件时，终端按 Host 列出的路径读出内容，再送一次
  -> 无模型 Flow 运行（host_tool_call）-> LinnyaCommandTool -> invoke
  -> 会话工作目录准入 -> 写输入文件 -> invokePluginCliContribution -> prepare / execute
```

`linnya_command` 工具只由这个入口登记，不在 `linnya tools` 的清单里，也不能进 Agent 的工具白名单：对话里的 Agent
在 Shell 里直接运行同一行命令。工具卡和对话记录因此能看到外部运行过什么。

## 哪些命令能从外面运行

- 内建命令看 `@app/schemas/linnya-commands` 的目录：登记为 `both` 的才开放，其余在 `check` 里说明该去哪里用。
- 新增 Shell 命令不会自动开放。改成 `both` 前先确认它不调用模型，并且对外部调用方的限制已经写进它自己的用例；
  这个入口没有审批卡，不能指望执行时再问用户。`schedules` 的限制见[定时任务](../scheduled-tasks/README.md#外部调用方)。
- 已启用插件的命令都能运行，声明了 `hostInference` 的除外：以退出码 69 拒绝，说明改由 Linnya Agent 运行。

## 身份与权限

- 会话、运行与工具调用身份来自本次 ToolContext，不读取 argv 或调用方自报值；invocation ID 以工具调用 ID 为前缀。
- 权限取根运行启动时冻结的 `CommandRunPermissionSnapshotV1`：`internal_data_access` 决定能否读写内部数据，
  `permission_level` 为只读时拒绝写文件或写内部数据的命令。只有人能批准的规则不因外部调用方放宽。
- 改动记到谁名下：工具按 ToolContext 得出（`resolveToolWriteActor`，与文件工具同一条规则），记为 external 并带运行身份，
  项目概览的“最近修改”显示“名称 · CLI”。
- 运行登记时冻结的外部发件人（入口加调用方自报名称）经 `externalSender` 交给插件，插件用它标出改动是谁经命令行做的，
  例如画布的改动组。名称 Host 核实不了，任何权限判断都不读它。

## 输入文件

单个参数最多 4096 字符，长内容放在文件里。命令在自己的 plan 里用 `inputFiles: [{option, path}]` 说明哪些参数是文件，
终端和调用方都不用另外声明：

- 外部终端里，相对路径按终端当前目录理解。只有终端读本机文件，读出 UTF-8 文本随请求送来；`conversation:/` 开头的指对话里已有的文件，不用送。
- Host 把每份文件写到会话目录的 `inputs/<文件名>`，并把 argv 里的本机路径换过去（`placeInputFiles`）。对话里留下的就是换过的命令行。
- 一条命令最多 8 份。写入要求运行不是只读档，拒绝发生在写盘之前；写在会话目录准入内、命令 `prepare` 之前。
- 同名整份替换：先写同目录临时文件再改名，命令读到的是旧文件或完整新文件。`inputs/` 若被换成链接或不是文件夹就不写入，
  按未知异常只回关联号（阶段 `write_input_files`），核对规则见[对话工作目录的子文件夹](../../adapters/conversation-subdirectory/README.md)。
- 输入文件随会话删除。工具参数会记进事件，所以内容在工具记录里可追溯，界面工具卡只显示命令行。

## 结果与失败

- 命令在 `withAdmission` 内执行，截图、导出等写入期间会话删除流程会等它结束。产物以 `conversation:/` 地址出现在命令的输出里。
- 工具结果（`LinnyaCommandToolResultDataSchema`）只含 argv、退出码、stdout 与 stderr，不含会话目录：它会写进事件并显示在界面。
  会话目录只在 `commands` 回执的 `conversation_directory` 里给终端，终端据此在 stderr 写出产物的本机路径。
  命令自己的输出可以带本机路径，例如 `schedules folder` 给出放脚本的文件夹。
- 命令没做成时是失败的工具调用，错误文字是命令自己的 stderr 与 stdout，`error_code` 写 `linnya_command.exit_<退出码>`。
  终端据此决定自己的退出码，不解析文字，对应关系见 [Linnya CLI](../../../../../apps/linnya-cli/README.md#5-输出与退出码)。
- Host 自己的拒绝用同一套退出码：2 参数错误，69 插件不可用或命令要用模型，77 权限不足，130 取消。
- 未知异常经 `LinnyaCommandDiagnosticPort` 在宿主日志记录关联号、阶段、身份与真实异常，结果只给关联号与退出码 70。
  运行前核对时出的异常同样处理（阶段 `check`），那时还没有对话，日志里没有对话和运行身份。

## 测试

`__tests__/linnyaCommand.integration.test.ts` 用真实插件注册表、会话目录准入与 `LinnyaCommandTool` 覆盖上面的核对、权限、输入文件与失败；
`functions/placeInputFiles.test.ts` 覆盖文件命名与参数改写。终端一侧和完整链路见
[Linnya CLI](../../../../../apps/linnya-cli/README.md)。
