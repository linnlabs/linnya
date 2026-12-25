# core_cli 工具运行时

## 职责

让 Linnya 之外的 Agent 和脚本运行一部分 [Core CLI](../core-cli/README.md) 命令。不调用 Linnya 的模型，也不开放给 Linnya 对话内的 Agent（它在 Shell 中直接运行 `linnya <command>`）。

外部有两种写法，执行完全相同：

```text
linnya schedules … --project ID              终端里直接运行，stdout 只有命令自己的输出
linnya tools call core_cli --project ID …    同一条命令放进 argv，返回整条工具消息
  -> conversation-control：无模型 Flow 运行（host_tool_call）
  -> ToolNode -> CoreCliTool
  -> CoreCliToolRuntimePort.invoke
  -> 命令清单校验 -> 会话工作目录准入 -> invokePluginCliContribution({ target: { kind: 'core' } }) -> createCoreCli prepare / execute
```

## 开放哪些命令

- 只放行 `@app/schemas/linnya-commands` 的 `SHARED_LINNYA_COMMAND_NAMES`：`history`、`diff`、`restore`、`schedules`。其余 Shell 命令（如 `conversations`、`changes`）在 `prepare` 之前以 `permission_denied` 拒绝，消息列出可用的命令。
- 新增 Shell 命令不会自动开放。加进清单前先确认它不调用模型，并且对外部调用方的限制已经写进它自己的用例；这个入口没有审批卡，不能指望执行时再问用户。
- `schedules` 的限制由[定时任务](../scheduled-tasks/README.md#外部调用方)执行：外部新建的任务，以及被改过运行内容的任务，等用户启用。

## 权限

- `internal_data_access` 与 `permission_level` 由共享执行核心 `invokePluginCliContribution` 按运行启动时冻结的权限快照统一裁决；Host 推理固定不可用（`hostInference: { status: 'unavailable' }`）。
- `restore`、以及 `schedules` 里除 `list`、`show`、`runs` 之外的子命令声明内部数据写权限，`read_only` 或禁用内部数据的会话在执行前被拒绝。`restore` 还要求 `--to` 指定目标编号并用 `--yes` 明确确认。
- 执行者随命令桥传到文档恢复和定时任务的改动记录，沿用原有变更登记。
- `diff` 显式 `--out` 声明 `conversationFiles: 'write'`，在 `read_only` 档位下会在 `execute` 前被拒绝；`history` 和不写文件的 `diff` 可在 `read_only` 档位执行。回执通过 `conversation_directory` 与 `conversation_files` 把产物的本机路径交回调用方。命令自己的输出可以带本机路径，例如 `schedules folder` 给出放脚本的文件夹。

## 失败怎么交回

命令没有成功时，工具失败消息的 `error_code` 写 `core_cli.exit_<退出码>`（`@app/schemas` 的 `formatCoreCliErrorCode`）。外部命令行据此决定自己的错误码和退出码，不解析失败文字，对应关系见 [Linnya CLI](../../../../../apps/linnya-cli/README.md#5-输出与退出码)。
