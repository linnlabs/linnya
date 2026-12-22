# Conversation Draft

别的页面要“开一段新对话，并替用户写好开头”时用这里。

- `orchestration/openDraftConversationWithText.ts`：经导航端口进入新对话（未保存的页面会先询问），把文字接到该范围的草稿末尾并聚焦输入框，不发送。
- `orchestration/openDraftConversationWithAgent.ts`：经导航端口进入新对话，用统一的会话 Agent 选项选中指定用户 Agent，保留原有未发送草稿并聚焦输入框，不发送；取消离开当前页面时什么都不做。
- 使用者：Agent 管理页的“让 Linnya 画”和编辑页的“试聊”。
