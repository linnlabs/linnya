# Project Conversations

回答“这个项目里有哪些对话，各自谁在用、聊了几轮、改过哪些文档、占了多少存储”，并给其他 Agent 读别的对话。
共享合同在 `packages/schemas/src/project-conversations.ts`，走本地 HTTP `/api/v1/project-conversations`
（路由见 `src/features/project-conversations`）：占用测量要读对话工作目录，这个端口只在 HTTP 装配层可用。

- 列表：对话持久化里属于本项目的对话。Agent 分两项：回复过的 Agent 取自根运行（`kind = agent` 且没有父运行），
  按 Agent 去重、最近回复的在前；当前选用的 Agent 取自对话。[内部身份查询](../../agent-registry/agentDefinitionResolver.ts)同时排除注册为 `internal` 的运行和旧库中标题生成、单轮写作等已退役的内部运行。默认 Agent 与未记录 Agent 的运行都写作 `null`（`toReadModelAgentId`）。概念区分见
  [产品模型总览 §5.2](../../../../../docs/product-model-overview.md#52-agent-自由注册)。轮次是用户消息数。置顶在前，再按最近活动。
- 发起入口 `origin`：读自对话 metadata（只有 Linnya CLI 的工具调用创建的对话带 `linnya_cli`，读取经事件库的 `readConversationOrigin`，与对话历史合同同一个口径）。CLI 的工具调用是没有模型的 Host 工具运行，运行记录里的 Agent 是默认 Agent，但并没有 Agent 回复；所以带 `origin` 的对话 `replied_agent_ids` 恒为空，由 `origin` 说明这是 Linnya CLI 在用，不会显示成“Linnya Agent”。代价：用户在界面里接着这个对话向某个 Agent 提问，那次回复也不计入回复过的 Agent（目前 CLI 只用于开发与评测，没有为此引入按运行区分的标记）。
- 派出的子 Agent：详情里按 Agent 计子运行次数（含多层子运行），次数多的在前，同样不算内部 Agent。子 Agent 还没有面向用户的名字，界面目前只显示合计的“子任务 N 次”。
- `queryProjectConversations` / `POST /:projectId/query` 是面板和 Shell 的同一查询，统一 query、Agent、活动日历窗口、文档有无及五种排序。Agent 筛选看对话里的执行者（`projectConversationActorIds`：发起入口在前，其后是回复过的 Agent `replied_agent_ids`），筛选值 `default` 即默认 Agent，`linnya_cli` 是 Linnya CLI 创建的对话，不拿当前选用的 Agent 替代；这些值与 Shell 内建 CLI 输出的 `agents` 一致。入口值与 Agent 注册表 ID 共用一个取值空间，注册表 ID 不得取 `linnya_cli`。结构化筛选先于全文搜索的 200 条上限；置顶在前，未测占用组内末尾。活动是宿主当地今天、含今天的七天/三十天，跨夏令时按日历计算。Agent 本地化名称排序仍归 Renderer 展示层，CLI 不开放该排序。
- 查询返回[当前执行事实](../conversation-activity/README.md)，基于 RunRegistry 与 Commands 审批 owner，不新增状态表、不消费“已查看”。list/read 的项目范围都由已授权调用方给出。
- 改过的文档：[行动账本](../../../../domains/action-ledger/README.md)按对话去重计数；详情另给每份文档的类型、最近改动时间、
  是否已删除（已删除不可打开），内建 Markdown 再给待审阅修订数。
- 详情的第一个问题与最后的答复取自[可读对话](../../../../../docs/conversation-platform/06-read-model.md#8-可读对话)，
  各截取开头 600 字。
- 搜索：标题命中在前；内容只搜可读对话，三字以上经 FTS5 trigram 缩小候选，不足三字逐条扫描，都按字面再比较，
  给出命中处前后一小段。最多 200 个对话，超出时 `truncated`。
- 读别的对话（`readConversationTranscript`）：按序号翻页读一个对话的可读消息，范围由调用方传入；
  现在只有项目范围，范围外的对话与不存在的对话一样返回空。Agent 入口是 Shell 内建的 `linnya conversations`。

## 占用

对话占用分三项：对话记录（这个对话在数据库里的全部记录，含执行过程：事件、UI 消息、子运行轨迹）、
附件（它引用的资产字节，被多个对话共用时每个对话都计入并标出共用）、过程文件（对话工作目录，读不出时为 `null`，不当作 0）。

全量测量在大库上要几秒（2026-11 开发库约 7 秒），所以结果缓存在 `conversation_storage_usage`：
测量时间早于对话最近活动即视为过期，列表里给 `null`，由界面在打开对话页时分批（每批 8 个）补测。
清理过程文件复用存储空间的接口，清理后界面重测这个对话。删除对话时缓存随对话级联删除。

不负责：对话的写操作（置顶、改名、删除）归对话领域；状态读取不授权跨对话执行、恢复、停止或审批。

```bash
pnpm exec vitest run src/app-hosts/linnya/application/project-conversations src/app-hosts/linnya/adapters/persistence/readable-conversation
```

## 真实入口验收

`scripts/e2e/project-conversations/desktop.acceptance.mjs` 启动隔离 Desktop，用 canonical event facts 建夹具，对照面板与 Host 的筛选/排序、项目切换与错误日志，输出验收清单和截图。Shell 的 native bridge 业务测试覆盖真实 zsh 调用与跨项目拒绝。`scripts/e2e/project-conversations/benchmarkProjectQuery.ts` 使用内存数据库观测 500 个对话在不同历史运行规模下的查询耗时与返回候选行数，不连接开发库。
