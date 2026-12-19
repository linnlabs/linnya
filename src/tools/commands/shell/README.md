# Shell Tool

`shell` 是 Agent 调用本机 Shell 的薄工具入口。它只解析参数、调用 host 注入的 runtime 并把结果投影成稳定的 Agent 观察，不直接访问文件系统、启动 child 或解析平台对象。

## 参数

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| `command` | 是 | 完整命令文本，禁止 NUL，最多 12,000 个 Unicode 字符；长资料使用现有物理文件路径，不把全文粘进命令 |
| `description` | 否 | 用于对话命令卡、审批卡和工作台展示的一句用户说明。单行、去除首尾空白、1–200 字符。空串、多行、含控制或格式字符以及超长值按缺省忽略，不拒绝命令。不参与权限、风险、审批匹配、命令身份、幂等或去重 |
| `cwd` | 否 | Shell 的物理工作目录。省略时使用当前对话目录；相对路径会以该目录为基准解析，绝对路径按操作系统路径处理 |
| `interactive` | 否 | 是否为本次调用启用 PTY |
| `requires_write_access` | 否 | 只读档位下申请写入审批；不会自行扩大标准/完全访问的文件边界 |
| `initial_wait_ms` | 否 | 首次返回 running handle 前等待，整数 250–30,000 ms，不是总时长；长任务用 `process` 的 `action.type="wait"` 和 `action.wait_timeout_ms` 续等 |
| `hard_timeout_seconds` | 否 | 命令总运行期限 |

`description` 帮助非程序用户理解这一步在做什么：模型用用户正在使用的语言写一句简短说明，例如“渲染第三页幻灯片”，不复述命令，也不提前声称结果。它随工具参数实时和落盘到命令卡片，并随冻结 proposal 进入审批投影。工作台待批准项直接采用审批投影的说明，执行中的步骤从断点读取原始参数后先按相同合同校验，再按版面裁剪。缺少说明时，分别显示审批原因或动作名。所有权限、风险、审批匹配、命令身份、幂等和去重规则都不读取它。

## 返回结果

工具始终返回 `StructuredToolResult` JSON：

- `data` 给程序和 Renderer 使用，包含 `status`、`processHandle`、`terminal`、输出引用和展示事实。
- `data.terminal` 与模型控制首行 `command_control.terminal` 使用[公开终态摘要](../../../../packages/schemas/src/commands/commandToolDisplay.ts)：`outcome=exited` 时查看 `exitCode`；`completed` 只表示工具已收齐终态。Commands domain 内部的完整 `process_exit` 不在此公开摘要中。命令进程退出0仍须结合所调用CLI的业务响应判断结果，尤其管道的最后一个进程可能掩盖前段CLI失败。
- `observation` 给模型使用：控制首行在外、命令正文进入动态不可信数据边界；不包含内部路径、PID、owner generation 或完整 raw artifact。
- `running` 结果必须带可供 `process` 使用的 opaque handle。
- `completed` 结果必须等待可信终态和输出结算后再返回。

## 参数拒绝

正式 `ShellToolArgumentsV1Schema` 在 `ShellTool.validateArguments` 接纳阶段执行，非法参数不会
发布 `tool_process(start)`，也不会进入目录准入、审批或进程启动。ToolRegistry 将其记为
`errorKind: protocol`、`errorCode: shell_protocol_violation`；命令启动后的失败仍属于原运行时合同。

错误提示按字段定位，给出通过同一 parser 的最小结构示例，并区分 Shell 首次等待与 Process
后续等待；不回显命令全文、cwd 或未知字段的值。未知字段还会列出正式 schema 的合法字段名，
但仍严格拒绝，不删除、不猜测或改参重试。
`initial_wait_ms` 超过上限时不会自动截断，模型必须按提示修正后重新提交。

提示投影见 [shellProtocolViolationMessage](./functions/shellProtocolViolationMessage.ts)，不拥有第二份
字段或范围准入规则；通用字段拼写建议由 Linnkit 拥有，Shell 不实现近似匹配算法。

## 使用边界

- Workspace 正式文档使用文件工具；物理文件检索、批处理、解析、计算、脚本和进程操作可用 Shell。不同工具的地址空间与组合能力不同，不以降低 Shell 使用比例作为优化目标。
- 每次调用创建新 Shell；`cd`、环境变量和 PTY 状态不会跨调用持久化。
- 网络和外部 CLI 按产品合同开放，Linnya 不负责它们的安装、版本或行为。
- 三档权限都不授予 GUI control；`full_access` 取消命令审批，并跳过标准档的命令文件写入边界，仍按当前 OS 用户权限执行。Shell 及其后代不得启动新的 GUI、普通 App 身份、Dock tile、控制台窗口或任务栏窗口。
- Shell 只理解操作系统文件系统路径。Agent 可以在 Shell 中执行 `pwd` 读取当前物理目录，也可以用 `cwd` 指定物理路径；内部默认目录不会因为工具结果而自动泄露。
- `/README.md` 这类以 `/` 开头的路径属于 Workspace 文件工具的虚拟路径，不应直接作为 Shell 的 `cwd` 或命令参数使用。
- Shell 创建的物理文件和 Workspace `write_file` / `edit_file` 写入的 VFS 文档当前没有自动同步。需要让 Shell 读取某份 Workspace 内容时，必须先有明确的物理文件来源；不能假定 VFS 文档已经落在 conversation cwd 中。
- Shell 主描述对所有 Agent 说明：`workspace:/` 是数据库 VFS 文档，`conversation:/` 对应本次物理工作目录，`file:///` 对应宿主绝对文件；三者不自动同步。不能通过查找应用存储或数据库恢复 Workspace 文档。相对 OS 路径默认落在当前会话，`/tmp` 跨会话共享且不参与 Linnya 会话清理；这不表示操作系统永不清理它。
- macOS pipe/PTY 保留只读及标准档写入范围限制；Windows pipe/PTY 使用当前用户和 Job Object 管理进程树，不创建隔离账户或申请管理员初始化。两端均不提供专门的内部存储读取隔离。
- 1/2 档命令直接引用凭据文件或所在目录时弹出审批，可允许本次或记住本对话中的相同命令和 cwd；完全访问直接执行。静态提示不能识别脚本内部读取、动态拼接或路径别名，不能作为文件保密保证。`internal_data_access` 仍只约束正式插件 CLI bridge。

实现入口：[ShellTool.ts](./ShellTool.ts)。业务测试见同目录 `__tests__` 和 App Host 的 `shell-runtime` integration 测试。Workspace 虚拟路径与 Shell 物理目录的边界见 [Workspace 工具说明](../../workspace/README.md) 和 [Commands README](../../../domains/commands/README.md)。
