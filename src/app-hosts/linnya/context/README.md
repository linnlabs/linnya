# Linnya Context Bindings

Layer: `app-host`

`src/app-hosts/linnya/context/*` 承接 Linnya 专属的上下文绑定层。

这里负责：

- request/contracts 的产品形状
- 用户输入的模型可见内容与原文转换
- app-specific 的 orchestrator factory
- Linnya 产品语义的 fence 注册与注入归并

这里不负责：

- shared context algorithm
- provider / preprocessor pipeline core
- working-memory / automatic compaction 的共享实现

真实 owner 边界：

- 通用 context core/profile：
  - 独立 Linnkit 仓的 `src/context-manager/*`
- Linnya 默认 context policy：
  - `src/app-hosts/linnya/context-policies/*`

## 已接纳研究范围

`AgentInvokeRequest.researchScope` 保存研究 Agent 首次接纳的 `ResearchRunArgs`；原 query 与
正式会话、编辑器上下文保持独立。CLI wire 字段为 `ConversationOptions.research_scope`，经
HistoryBuilder 投影后由 registry admission 校验。Host request schema 必须保留该字段，使
run descriptor、冻结系统提示与 root adapter 读取同一范围；恢复不能用新请求重算。

## 持久系统通知

`host-notification` 在 `agent/registerLinnyaFences.ts` 登记，正文由 Host 转义。所有发送方都须按 `HostNotificationAttrsSchema` 提供来源和摘要。格式化时校验属性，只把正文送给模型。时间线按发送方的文案键解析摘要，原文不用于显示。Graph、Agent 任务、消息编排和最终格式化共用 `linnyaFenceRegistry`。只有 Host 持久队列给出的通知带 `notificationId`，运行中由独立端口提供。Linnkit 在格式化时为每条通知加上系统标记，模型协议角色为 `user`，时间线角色为 `system`。送达和回放规则见 [Linnkit 持久系统通知](https://github.com/linnlabs/linnkit/blob/main/docs/integration/host-notifications.md)。

## 当前轮文档上下文

Linnya host 会把当前轮的页面上下文、文档片段、引用内容等产品语义转换成 `fences[]`，再交给 linnkit 的 context manager 组装进最终 LLM messages。

产品请求中的 `document_fragment/context_before/context_after` 由本层读取并转换，不是
Linnkit 的消息类型。框架接入只使用 `context_injection` 与注册的 fence；不能因为旧 npm
版本的 schema 曾接受同名消息类型，就绕过 Host 转换或在框架内保留产品兼容分支。

约定：

- `document-context` 是当前轮 user-side 上下文，只应在最终当前 user message 的 `<user_request>` 前出现。
- `project-context` 统一承载项目名称、描述、本地文件夹与 Renderer 已接纳的轻量文件清单；不得让 `document_list` 停留为无人消费的请求字段。
- 本地文件夹的用法（什么时候写进去、没有备份、找不到时怎么办）只跟着位置出现在 `project-context` 里，不写进各 Agent 的系统提示。没有文件夹的项目不多出一个字，子 Agent 与插件的 Agent 也读到同一份规则。
- 页面上下文、文档标题、文档片段需要归并成一个 `<document_context>`，避免同一轮出现多个重复的文档上下文块。
- `page_context.document` 是文档身份的权威来源；Slides 的 `slides_summary` 只保留当前页、总页数、警告数这类轻量状态，不重复输出 presentation id/title/version/layout。
- 用户交给 Agent 处理的评论走 `document-comments` fence，内容由 [comment-agent-runs](../application/comment-agent-runs/README.md) 生成。讨论随时会变，每次交都带全文，不写入历史。
- 点选 PPT 元素这类短期精确源码上下文走独立的 `selected-slides-element` fence，不写入历史消息，避免 source slice 过期后误导后续编辑。
- 通用 child-run 继承当前轮 `project-context` 与所有 `category=current-view` 的 Fence 快照；selection、引用、附件和父会话历史仍按各自显式策略处理。

推荐阅读：

- `src/app-hosts/linnya/context/agent-context-unification-plan.md`
- [Linnkit Context Fence 合同](https://github.com/linnlabs/linnkit/blob/main/docs/integration/context-fences.md)
- `src/app-hosts/linnya/context-policies/README.md`
- `src/app-hosts/linnya/agent-registry/README.md`
