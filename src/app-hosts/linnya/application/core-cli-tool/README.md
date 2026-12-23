# core_cli 工具运行时

## 职责

外部 Agent 通过 `linnya tools call core_cli` 调用安全无模型的 Linnya Core CLI 子集，不调用 Linnya 的模型，也不开放给 Linnya 对话内的 Agent（Linnya Agent 继续在 Shell 中运行 `linnya <command>`）。

```text
linnya tools call core_cli
  -> conversation-control：无模型 Flow 运行（host_tool_call）
  -> ToolNode -> CoreCliTool
  -> CoreCliToolRuntimePort.invoke
  -> 外部白名单校验 -> 会话工作目录准入 -> invokePluginCliContribution({ target: { kind: 'core' } }) -> createCoreCli prepare / execute
```

## 白名单与权限

- 命令目录和运行时共用 `@app/schemas/linnya-commands` 的 `CORE_CLI_EXTERNAL_ALLOWED_SUBCOMMANDS`。参数先经白名单检查（开放 `history`、`diff`、`restore`、`needs`、`decisions` 和 `agents`；`--help` 仅列出外部允许的子命令），其余 Shell 命令（如 `schedules`、`conversations`、`changes` 等）在 `prepare` 之前以 `permission_denied` 拒绝。
- `internal_data_access` 与 `permission_level` 由共享执行核心 `invokePluginCliContribution` 按运行启动时冻结的权限快照统一裁决；Host 推理固定不可用（`hostInference: { status: 'unavailable' }`）。
- `restore` 要求 `--to` 指定目标编号并用 `--yes` 明确确认，声明内部数据写权限。`read_only` 或禁用内部数据的会话在执行前被拒绝。执行者随命令桥传到文档恢复事务，沿用原有变更登记。
- `agents` 读取用户自定义 Agent，写操作沿用内部数据写权限；写时执行者取 Host 冻结的运行记录，外部入口记为 `external`，定时运行、子运行和选中其他 Agent 的运行拒绝。
- `diff` 显式 `--out` 声明 `conversationFiles: 'write'`，在 `read_only` 档位下会在 `execute` 前被拒绝；`history` 和不写文件的 `diff`可在 `read_only` 档位执行，回执通过 `conversation_directory` + `conversation_files` 把本机路径交回调用方，工具结果本身不含本机绝对路径。

`needs list` 读取本项目。`needs confirm` 需要写权限和用户在窗口中的确认。Host 在通过白名单的工具入口绑定来源，运行登记中的自报名称只用于展示。`needs` 和 `decisions` 先释放调用会话的排他准入，再由材料读取方逐卡准入，避免读取本会话文件时等自己。等待和断连处理见 [Conversation Control](../conversation-control/README.md)。

`decisions` 只开放提交、列出、查看和撤回，作答与转交在解析后以退出码 77 拒绝。答复由外部 Agent 自己读取，规则见[外部 Agent 提的卡](../conversation-decisions/README.md#外部-agent-提的卡)。
