# Conversation delegation links（侧栏里的派活关系）

保存“被派对话 → 派它的对话”，让侧栏把被派出去的对话收在派它的那一行下面。派活本身归 Host 的 `application/conversation-delegation`，这里只读 `GET /api/v1/conversation/delegations`。

## 折叠规则

`functions/foldDelegatedConversations.ts` 是唯一规则：

- 被派对话折在派它的对话下面，默认收起，行上写数量。多层派活一律归到最外层，只缩进一级。
- 派它的对话不在当前列表（已删除、属于别的项目）时，按普通对话显示。
- 置顶的对话自成一行。
- 正在打开的对话在折叠里时，那一组自动展开，高亮不会丢；派它的对话排在默认显示的几行之后时也会一并列出。
- 收起的一组显示里面最需要处理的运行状态，文案和圆点与 [conversation-activity](../conversation-activity/README.md) 相同。

搜索结果、历史下拉和通知不折叠，始终能直接打开。

## 刷新

`orchestration/conversationDelegationLinkLifecycle.ts` 先读一次，之后随对话活动的变化信号重读。派出对话必然产生一次运行，不需要另一条信号。读取失败保留上一份；从没读到时侧栏全部平铺。
