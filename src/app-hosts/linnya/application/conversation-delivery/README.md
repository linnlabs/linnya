# 对话后台送达

[ConversationDeliveryPort](./definitions/conversationDelivery.ts) 用于需要跨窗口、跨重启保留的输入。用户临时插话仍由 [Flow](../../adapters/flow/README.md) 的内存队列处理。领取结束通知使用自己的表和生命周期，两种持久通知共用执行边界。

## 调用方

调用方在自己的 Workspace 写事务中调用 `enqueueInTransaction`，业务结果和投递一起成立。请求编号在工作区内唯一，重试须带相同目标、来源、时机、正文及摘要。提交后调用 `poke`，通过 `read` 区分等待、已写入某次运行、起轮失败和撤销。撤销与业务撤回同事务，只影响尚未送达的记录。

正文交给模型，必须写明发话者。决策答复由答复方提供准确的选择人、选择和附言，并提供对应的本地化摘要。主控派单和系统提醒由[派活模块](../conversation-delegation/README.md)生成。时间线使用 Host 通知的系统行，只显示摘要，不增加用户消息计数。

## 进入对话的时机

| 目标现状 | Host 行为 |
| --- | --- |
| 正在执行 | `next_step` 在工具批次结算后由 `PendingNotificationPort` 接纳。`when_idle` 继续等待 |
| 等交互、等审批、暂停或正在停止 | 保留消息及原断点，不代答、代批或替换运行。用户恢复后仍可在工具边界收到 `next_step` |
| 首次执行或正常完成且已收口 | 按入队顺序合并同一对话的待送达项，使用一次 `nextDetached`。被派对话同时受项目名额限制 |
| 已取消 | 留给用户下一次主动发话。用户普通发送也会接纳未送达的提醒和起轮失败项 |
| 上次执行失败 | 原工作不自动重放。显式续派接受同因重试检查，普通待办留给用户 |
| 进入删除流程或已删除 | 取消未投递项，接纳门内要求原身份存在。清空工作目录期间等待 |

Host 起轮从模型节点开始，使用空查询和回复起点围栏。研究等 Agent 的首次范围校验读取本批正文。运行描述符记录接纳的事件编号，初始断点前恢复可重建该批。模型上下文和时间线都以持久的 `context_injection` 为准。事件、送达标记与断点由 [SqliteExecutionCommit](../../adapters/persistence/execution-commit/sqliteExecutionCommit.ts) 一起提交。

[起轮流程](./orchestration/createConversationDelivery.ts) 在 Flow 的运行接纳事务内重查目标、上一轮、待送达编号和名额。用户先占用前台时保留未送达项。因模型或 Agent 不可用等原因无法启动时记录失败原因，显式 `poke`、模型目录变化或 App Server 重启可重新核对，不定时空转。生命周期与订阅由[运行装配](../../adapters/conversation-delegation/index.ts)持有。
