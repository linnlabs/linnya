# 决策卡存储

`conversation_decisions` 保存[决策卡](../../../application/conversation-decisions/README.md)的提案、关闭、转交与答复。表由 conversation schema provider 创建，随对话级联删除。

- 提案 JSON 写入和读出都经过 `@app/schemas/conversation-decisions` 解析。送达时按本批答复编号定位同一对话的原卡，从已存的 `answered_by` 判断是否有用户本人作答。
- `readUserDecisionAnswers` 按答复时间列出未删除项目里用户本人答复的原卡。读取使用相同的提案和答复合同，不加载材料文件。
- `cleanupConversationDecisions.ts` 由 EventStore 在删除对话、截断历史的同一事务里调用。删除主控时，在外键清空派活关系之前检查直接派出的对话是否有开放卡。主控角色变更也复用未转交开放卡查询。默认角色资格发生变化且存在这样的卡时，EventStore 在成功写入后通知界面重新判断责任。
- `conversationDecisionSignal.ts` 是进程内的变化信号，不带内容。事务里发出的信号经合并延迟后才送到界面。

## 说明与答复的存储

[Host 升级](../../../../../electron-main/services/database/migrations/v90-to-v91-decision-body.ts) 将旧卡几段文字合成 Markdown，原图片、文档和文件写成正文引用，前后对比拆成同段两张图，网页只留链接。沿用原摘要、文档节点和版本，迁移不读磁盘原件，避免把后来改过的内容认成提卡原件。身份、状态、答复、转交与送达均保留。运行时只解析现行提案合同。

[来源与读取时间](../../../../../electron-main/services/database/migrations/v91-to-v92-external-decisions.ts)：`external_sender` 记外部 Agent 的入口和自报名称，对话里提的卡为空。`answer_read_at` 只对外部卡有意义，记它第一次读到答复的时间。运行说明会在运行结束后清理，所以来源随卡保存，不在读取时推断。

几个方案都没选也是有效答复。是否已答以卡片状态和答复记录为准，空的 `option_id` 对应答复人的非空要求。
