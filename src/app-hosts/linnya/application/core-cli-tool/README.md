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

- 参数先经白名单检查（首批仅开放 `history` 与 `diff`；`--help` 仅列出外部允许的子命令），其余 Shell 命令（如 `schedules`、`conversations`、`changes` 等）在 `prepare` 之前以 `permission_denied` 拒绝。
- `internal_data_access` 与 `permission_level` 由共享执行核心 `invokePluginCliContribution` 按运行启动时冻结的权限快照统一裁决；Host 推理固定不可用（`hostInference: { status: 'unavailable' }`）。
- 显式 `--out` 声明 `conversationFiles: 'write'`，在 `read_only` 档位下会在 `execute` 前被拒绝；只读模式（`conversationFiles: 'none'`）可在 `read_only` 档位执行，回执通过 `conversation_directory` + `conversation_files` 把本机路径交回调用方，工具结果本身不含本机绝对路径。
