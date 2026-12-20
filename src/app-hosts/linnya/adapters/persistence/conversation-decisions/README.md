# 决策卡存储

`conversation_decisions` 保存[决策卡](../../../application/conversation-decisions/README.md)的提案、关闭、转交与答复。表由 conversation schema provider 创建，随对话级联删除。

- 提案 JSON 写入和读出都经过 `@app/schemas/conversation-decisions` 解析。送达时按本批答复编号定位同一对话的原卡，从已存的 `answered_by` 判断是否有用户本人作答。
- `readUserDecisionAnswers` 按答复时间列出未删除项目里用户本人答复的原卡。读取使用相同的提案和答复合同，不加载材料文件。
- `cleanupConversationDecisions.ts` 由 EventStore 在删除对话、截断历史的同一事务里调用。删除主控时，在外键清空派活关系之前检查直接派出的对话是否有开放卡。主控角色变更也复用未转交开放卡查询。默认角色资格发生变化且存在这样的卡时，EventStore 在成功写入后通知界面重新判断责任。
- `conversationDecisionSignal.ts` 是进程内的变化信号，不带内容。事务里发出的信号经合并延迟后才送到界面。
