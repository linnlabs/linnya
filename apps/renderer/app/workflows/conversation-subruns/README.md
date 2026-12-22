# Conversation Subruns Workflow

插件公开端口 `conversationSubrunInvocationPort` 的宿主实现：把插件声明的 worker 和一组子任务转换成一次系统 `subrun_batch` 前台运行。插件侧合同见 [插件 AI 交互 §2](../../../../../docs/plugins/guides/12-ai-interaction.md)，子运行本身见 [Conversation Subruns](../../../../../docs/conversation-platform/10-subruns.md)。

- `functions/`：把请求映射为 `subrun_batch` 参数，生成 unit / subrun 身份。
- `orchestration/`：校验 worker、准备 run 头，经 `invokeForegroundRun` 发起。

## 运行与取消

- 运行登记在所在对话的 [interactive-run](../../../domains/conversation/features/interactive-run/README.md)，本目录不保存执行态。对话正忙时 `start` 直接抛错。
- `handle.cancel()` 只停自己发起的那一次：按运行编号取消后台，编号还没到就等它。用户已切到别的对话，或这一次已经结束，都不会影响其他运行。
- `completion` 在后台停下后以 `AbortError` 结束，之后可以再次发起。后台取消失败时运行继续，提示写进对话，与正文停止一致。
