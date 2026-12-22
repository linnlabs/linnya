# Conversation History

> 对话工作目录和删除顺序见 [Conversation Files Domain](../../../domains/conversation-files/README.md) 与 [Conversation Lifecycle Workflow](../../../app-hosts/linnya/application/conversation-lifecycle/README.md)。

```text
src/features/conversation/history/
├── definitions/            ✓ 跨层窄合同
├── history.schemas.ts      ✓ 类型定义
├── history.service.ts      ✓ 业务逻辑层
└── history.router.ts       ✓ API 路由层
```

## 当前能力

- `GET /api/v1/conversation/list`：按 scope 读取历史列表，返回后端排序游标；置顶会话优先。
- `PUT /api/v1/conversation/:id/title`：更新会话标题。
- `PUT /api/v1/conversation/:id/pinned`：更新置顶状态；取消置顶会清空 `pinned_at`。

置顶属于历史列表的持久化排序规则，写入链路必须经过 `HistoryService -> IEventStore`，不要在前端侧栏里维护临时状态。

## 查询与投影

HistoryService 从 EventStore 的窄接口读取分页和元数据，统一转换为 HTTP 字段。窗口、轮次和子运行轨迹由同一连接绑定的 `createSqliteUiMessagesReader` 读取。按收起读取的窗口响应除 `foldable_turn_ids` 外，可带这些轮次里真正派出去的用户 Agent（`turn_agents`）；没有时不带字段。Flow 在自己的端口中按前台范围分页读取事件，运行写入直接绑定同一 EventStore，不经过 HTTP 历史服务。已取消的会话 `mode` 不再出现在列表或 metadata HTTP 合同里；存储中旧 metadata 的该键保持原样。

## 删除边界

- `HistoryService` 必须注入 `ConversationDeletionPort`；这是删除 API 的唯一生产出口，不允许可选注入或缺失时退回 Repository 直删。
- `HistoryService` 不持有直接“删除整段对话”能力。它只处理 History 自己的读写；EventStore 的原子事实删除通过 App 生命周期工作流持有的窄 port 使用。
- 完整调用链固定为 `History router -> HistoryService -> ConversationDeletionPort -> App conversation lifecycle`。App workflow 先建立持久清理屏障并停止活动 owner，再删除工作目录、专属工具输出与证据文件、批准、对话事实和 identity metadata，最后完成 cleanup job。
- 首次用户删除的 `not_found` 返回失败；持久 job 恢复时事实已经不存在则按幂等成功处理。History 不得自行复制这两套语义。

## 当前窗口条件刷新

`GET /api/v1/conversation/:id/ui-messages/refresh` 接收已接纳的 `known_revision`、当前首尾 `sort_seq` 和 `follow_tail`。合同由 `@app/schemas` 的 `ui-window-refresh.ts` 统一定义。revision 未变只返回 `unchanged`；变化时复用正式 UI message/citation admission，在同一 SQLite 读取事务中返回 revision、行、citation closure 与分页元数据。

仅当前窗口覆盖真实尾部时允许追加，最多 320 行；达到上限保留首行并显示后续分页，不在后台裁掉阅读锚点。历史窗口不改成新 tail。本端点只读，不重启、恢复或订阅 run。
