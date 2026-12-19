# 决策卡存储

`conversation_decisions` 保存[决策卡](../../../application/conversation-decisions/README.md)的提案、关闭、转交与答复。表由 conversation schema provider 创建，随对话级联删除。

- 提案 JSON 写入和读出都经过 `@app/schemas/conversation-decisions` 解析。
- `cleanupConversationDecisions.ts` 由 EventStore 在删除对话、截断历史的同一事务里调用。删除主控时，在外键清空派活关系之前检查直接派出的对话是否有开放卡。即使没有转交记录，也要通知界面重新判断责任。
- `conversationDecisionSignal.ts` 是进程内的变化信号，不带内容。事务里发出的信号经合并延迟后才送到界面。
