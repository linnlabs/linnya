# 08 · 生命周期与执行态

> **What** · 组件挂载边界、run / transport / 导航三种生命周期的区分、HITL 控制面、取消三层屏障。
> **When to read** · 改 Surface / Host 结构、改取消或恢复流程、排查"切换不过去 / 半屏残留 / 取消后卡 loading"之前。
> **不变量** · [INV-30](./00-invariants.md#inv-30--运行态常驻不等于-dom-常驻)、[INV-29](./00-invariants.md#inv-29--projection-runtime-属于-conversation不属于当前页面)、[INV-06](./00-invariants.md#inv-06--释放语义分层)、[INV-31](./00-invariants.md#inv-31--请求--流实例作用域并发模型)、[INV-03](./00-invariants.md#inv-03--事实身份只在-durable-commit-后成立)、[INV-13](./00-invariants.md#inv-13--command-身份不能泄漏到-read-model)、[INV-32](./00-invariants.md#inv-32--取消完成是三层屏障不是-transport-状态)、[INV-33](./00-invariants.md#inv-33--跨-domain-执行态隔离)
> **Related** · [05 live 投影](./05-live-projection.md) · [06 read model](./06-read-model.md) · [07 渲染](./07-render.md)

---

## 1. 三种生命周期不可混用

这是本域最容易出错的地方。三者**互相独立**：

| 生命周期 | 由什么驱动 | 终点信号 | 释放什么 |
|---|---|---|---|
| **run** | 业务执行 | terminal `run_status` | 整个 run 及其 tool 索引 |
| **transport** | 网络请求 | `transport_end` / `transport_error` | 该 execution 的 controller 与在途答案状态 |
| **导航 / DOM** | 用户切页 | 组件卸载 | 只有 DOM 与展示选择 |

**导航不是 Runtime 生命周期事件。** 侧栏切换既不取消 run，也不释放投影（[INV-29](./00-invariants.md#inv-29--projection-runtime-属于-conversation不属于当前页面)）。

> 教训 8：可见页面不是运行态 owner。
> 教训 9：store 常驻不能推导出组件常驻。

---

## 2. 组件挂载边界（[INV-30](./00-invariants.md#inv-30--运行态常驻不等于-dom-常驻)）

**Surface 是内容结构的唯一 owner。** 空态与 `ConversationHost` 用 `v-if` / `v-else` **原子互斥**：

```html
<!-- ConversationChatSurface.vue -->
<div v-if="!shouldMountHost" class="empty-state-layout"> ... </div>
<ConversationHost v-else ... />
```

`shouldMountHost` 由 `shouldMountConversationHost(contentPhase)` 统一决定（[06 §5](./06-read-model.md)）：

```text
draft / ready-empty     -> false
history-loading / ready -> true
```

进入 `draft / ready-empty` → 卸载 Host。返回非空或历史 loading → 重新挂载。

这里统一的是**内容 owner、相位判断、消息列和输入框规格**，不是强迫所有 placement 使用相同排版：主区把 regular 输入框放在居中空态中；右侧复用 `ConversationEmptyState`，将同一个 regular 输入框放在底部 footer。位置与视觉密度必须独立，`side-pane` 不得映射成 `compact`。两种空态都只能拥有一个 composer，也都不能为了复用 footer 而重新常驻 Host。

### 2.1 为什么不能用 v-show 保留 Host

这条不变量是**真实事故**换来的，不是理论洁癖。

曾经为"保住后台投影连续性"把互斥分支改成 `v-show`，让 Host 常驻。后果：

```text
Host 常驻 → ConversationView（虚拟列表）、TimelineNav（内含 Teleport to="body"）、
            panel-footer、OverlayScrollbars 实例
         → 全部在 Surface 正在 patch 的【同一个 block】内递归拆除
         → 第三方滚动 DOM、Teleport anchor、虚拟列表同时争抢 vnode 所有权
```

Vue 内部表现为 `getNextHostNode` 读到 `el === null`、`unmountComponent` 读到 `component === null`。因为 `componentUpdateFn` 在 `patch` **之前**就把 `instance.subTree = nextTree` 赋值了，一次 patch 抛出会留下半挂载树作为下次更新的"旧树"，错误自我延续。又因为整个 flush 跑在 promise 微任务里，**一次抛出会中止该 flush 中其余所有组件更新**。

用户可见症状正是：

- 会话切换永远走不完（"切换不过去"）
- 新建对话时空态插到页面上半部，下半部仍是旧会话（`display:none` 与旧 View 的卸载都没执行）

**正确边界**：Surface 原子换树，store 独立续跑。后台投影连续性由 conversation-scoped store 保证（[05 §4](./05-live-projection.md)），**不得把组件实例当作 runtime owner**。

### 2.2 Host 内部资源跟随真实挂载周期

Host 内的 OverlayScrollbars、virtualizer、Teleport、observers 只跟随**真实组件挂载周期**创建和销毁。

禁止：

- 为保留后台投影而常驻隐藏 DOM
- 让延迟 projection commit 参与 DOM 生命周期决策

工作区主区和右侧都先进入 app-level `WorkspaceConversationSurface`，再进入同一个 `ConversationChatSurface` 状态机。`ConversationSidePane` 只是布局壳，不能成为第二个内容 owner；它只把 `side-pane` presentation 和可见活动态向下传递。项目初始化页属于预先 materialize 正式会话的专用嵌入场景，不得反向成为工作区 Surface 的实现模板。

### 2.3 消息树必须绑定不可变 render scope

`ConversationHost` 是导航身份 owner。它用 `conversationId` 给 `ConversationView` 建立挂载 key，
`ConversationView` 再向整棵消息树提供本次挂载不可变的 render scope：

```text
ConversationHost(conversationId owner)
  -> keyed ConversationView
  -> Message / ToolCallsMessage
  -> 需要读取历史资源的工具卡
```

叶子卡片不得直接读取 `assistantStore.activeConversationId`。active identity 会随导航变化，而
旧消息、异步组件和在途读取仍可能属于上一个 conversation；把两者组合会形成一个从未存在过的
资源地址。切换 conversation 必须重建 View，异步 continuation 只消费其所属 render scope，不能
在继续执行时重读全局 active state。

### 2.4 Host Subrun 详情不嵌套在 virtual row

Host 的 `subagent/subrun_batch` 父卡只渲染轻量进度，点击详情后由 `ConversationHost` 在同一滚动视口内用 `v-if/v-else` 结构性切换：

```text
ConversationView（父时间线）
          ↕ 结构性互斥，无 Transition
SubrunDetailSurface（完整 child 消息）
```

详情 scope 在打开时固定 `conversationId + parentMessageId + parentToolCallId + subrunId`，异步历史加载不得重读 active conversation。Host 保留 footer 与命令审批，但详情内不显示输入框。返回时按父 message identity 恢复进入前的精确 offset；不按数组下标、工具名或当前 active row 猜定位。

插件公开 `SubrunCard` 仍可使用 bounded 容器。该分支的正文必须直接条件挂载，**不得实例化 `Transition/BaseTransition`**；否则 async component、动态测高和 Transition 会共享 DOM anchor 生命周期，一次 patch 失败就可能留下 `subTree.el=null` 并持续报 `parentNode(null)`。Host 端到端测试必须覆盖父进度卡、详情切换、真实工具 presentation 和返回锚点；插件测试则单独覆盖 bounded 合同。

---

## 3. Foreground run 控制面

`features/interactive-run/` 是 conversation 正文 Agent run 的**唯一**控制状态源。状态按 `conversationId` 分区，保存：

```text
runId / turnId / executionId / status / pendingInteraction / 当前 transport controller
```

`startedAt` 只在从 active-run 查询恢复时带上（后端运行记录的开始时间），同一运行的后续事件沿用，换运行即清空；底部状态行用它计时。

### 3.1 单 foreground run（[INV-31](./00-invariants.md#inv-31--请求--流实例作用域并发模型)）

同一 conversation 同时最多一个 active foreground run。

不写入对话的辅助 Agent 运行拥有独立 `runId`，使用 `lane=auxiliary + visibility=none`，**不进入**正文控制状态和消息投影。它仍登记控制态，先写终态再释放断点，不支持续跑。无对话的文档审阅按[独立运行](../../src/app-hosts/linnya/adapters/flow/README.md#21-无对话的独立运行)结算。自动标题等[一次性调用](../development/ai-calls.md)不创建运行。

### 3.2 run 与 transport 分离（[INV-06](./00-invariants.md#inv-06--释放语义分层)）

```text
run_status      → 更新权威业务状态
transport_end   → 只释放同 executionId 的 controller
```

`awaiting_user` **仍为 busy**：交互只能通过原表单提交；输入框仍可输入，发出的是插话（§3.8），不代替回答。切换会话也不取消它。

busy 只表达占用，不再作为执行动画依据。统一 [execution-presentation](../../apps/renderer/domains/conversation/shared/execution-presentation/README.md)
从精确 conversation/run 的控制快照和消息事实派生展示，只有 running 允许执行动画。内部细分控制态只映射为“已暂停、进行中、AI 输出结束”三类用户状态，不显示暂停或重连的过渡文案；工具 loading 可以在可继续暂停后合法保留。普通工具、Subrun、思考、摘要与主画布活动归属遵守同一规则，禁止每个卡片单独解释 loading。工具 header 只在实际执行时显示 loading，其余状态留空。输入框只提供暂停、恢复、发送，收口期间禁用相应按钮。真实资源读取仍展示自己的局部请求状态。

暂停/停止请求发出后，尚未消费的进度事件不能把控制态改回 running；正式结算事件与命令失败对账继续由 interactive-run 收敛。

### 3.3 resume 的判定窗口

resume 从 claim 前就已经是一轮 Host execution，但 RunRecord 要到 incoming fact durable commit 后 `activate` 才转为 `running`。

这段窗口内**只能**由 Host completion registry 判断是否在途，**不能**从 `awaiting_user` 反推"没有 transport"。反推会让取消提前返回成功（见 §5）。

### 3.4 五类输入严格区分

| 输入 | 职责 |
|---|---|
| RuntimeEvent | 消息事实 |
| `context_usage_snapshot` | 每次成功 Prompt 的临时上下文占用投影 |
| `run_execution_metrics` | 工作统计投影 |
| `run_status` | 控制态 |
| `transport_end` / `transport_error` | 只收敛网络请求 |

任一类不能代替另一类。SSE 入口必须用共享 `validateSSEEvent`，并校验 wire `event:` 与 payload `type` 一致。HTTP 错误、reader 错误和缺 `transport_end` 的 EOF 只是 **transport failure**，禁止在前端伪造 RuntimeEvent `error` 或 run 终态。

### 3.5 transport failure 后的精确 run 结算

transport failure 发生时，transport owner 必须先 cancel/release reader 并释放本次 controller，随后
Interactive Run 编排才可请求：

```text
GET /conversations/:conversationId/runs/:runId/settlement
  → 等待 FlowExecutionCompletionRegistry 中该 run 的 pending completion
  → RunSupervisor.findByConversation(conversationId) 读取 durable registry
  → 校验 exact run、root、foreground 归属
  → 返回 active snapshot / terminal snapshot / null
```

这是一次精确 barrier read，不是轮询，也不允许用任意延时猜 Host 已完成取消。Host 必须先跨过同一
execution completion promise，再读取 durable run，避免在 client disconnect 与 Host finalize 之间返回
过期 active 快照。

Renderer 只同步 Interactive Run control read model：原 run 仍为 `awaiting_user` 时恢复正式 pending
interaction；同一 run 已换到新 execution 时替换旧 `submitting` snapshot；terminal 时同步真实终态；
服务端确认返回 `null` 时，Renderer 收口为本地 `failed` 并保留请求错误；结算查询失败则保留原身份进入 `reconnecting`，继续查询。二者都不能伪造 durable RunRegistry 的 `failed` 终态。
响应的 conversation、requested run 与 payload run 身份必须逐项相等。全过程不补造 RuntimeEvent、
`run_status` 或工具终态。

### 3.6 Desktop 与 CLI Runtime Host

Conversation Backend 有一套业务 owner、两种启动 Host：Desktop Electron Main 和源码 `linnya runtime start`。普通 CLI 命令只是短命客户端；`send` 返回或 `status --watch` 断开不会终止已接纳的 run。CLI Runtime launcher 是前台 App owner，Ctrl+C、SIGTERM 或终端关闭会收口它拥有的全部 run 和子进程，不提供退出后常驻。

同一 Workspace 通过 App Server 的 SQLite 排他锁只允许一个 Desktop/CLI owner。两种 Host 使用同一 HistoryService、RunRegistry、Flow 和投影，因此 CLI Runtime 写入的历史可在后续 Desktop 中读取；这不等于同时打开第二个 owner 直连数据库。不同 conversation 的 foreground run 可以并行，同一 conversation 的 foreground 主链仍互斥。

Renderer 页面、SSE reader 和终端观察者都不拥有执行事实。命令审批的 pending/settlement 也只在 App Server 保存：Desktop 使用已验证的 Renderer page，交互式 CLI Runtime 使用私有 Host presenter RPC，竞争回复只结算一次。普通 HITL 继续使用 Conversation Control `respond`，不能把两类审批身份混用。

App Server ready 必须同时满足数据库和 Conversation routes 可接流量。launcher 强制退出后，parent identity 会触发同一业务 shutdown；完成后关闭残余 pipe、撤销连接描述并释放 Workspace owner，允许原 Workspace 安全重启。

### 3.7 自动重试与持久继续

模型请求的 `retryable` 与整个 run 的可继续状态是不同判断。当前持久运行遇到不可自动重试错误，也可能保留断点进入 `paused`；`completed / failed / cancelled` 才是原 run 的终态。统一行为矩阵、预算归属、恢复限制与修改地图见 [13 · 模型重试、任务暂停与继续](./13-retry-and-resumption.md)。本节继续负责控件、transport 和生命周期接纳，不另建重试策略。

### 3.8 运行中插话

前台 root run 处于 `pending`、`running` 或 `awaiting_user` 时，用户发出的消息是**插话**：留在同一次 run 里，不新开 run，也不返回 `conversation_busy`。

```text
Renderer 发送 → POST /runs/:runId/steer（校验 conversation、root、foreground 与状态）
  → Host 待送达列表（App Server 内存，按 conversation + runId 归属）
  → 一批工具全部做完、回到模型之前，Linnkit 经 pendingUserInputs 端口取走
  → 写成 user_input（delivery=mid_run），与这次工具边界同一次提交
  → 实时推送同一条事实；下一次模型请求在工具结果之后看到它
```

- **送达点只有一个**：当前这批工具全部做完、回到模型之前。批次里还没开始的工具照常执行，正在执行的工具不打断。模型正在生成时到达的插话，等生成之后的那批工具做完；生成结束没有工具调用，run 就此结束。
- **等待用户时**：插话不代替批准或表单回答。用户提交交互、这批剩下的工具做完后照常送达。
- **撤回**：只对还没被取走的插话有效；正在送达或已送达时返回 `delivered`。
- **run 停下时没送达的**：Renderer 调 `POST /runs/:runId/steer/drain` 一次取回。`completed` 时第一条作为新消息发起下一次 run，其余在同一次接纳后接着作为插话交给它；`paused / failed / cancelled` 时回到输入框，不自动发出。
- **身份与权限**：插话按捕获时的 conversationId + runId 提交（INV-31），不改变 run 接纳时冻结的权限快照，也不改 Agent 或模型。
- **不落库**：待送达列表与输入框草稿一样不跨重启保存；送达本身由“提交成功才确认”保证不丢不重。
- **范围**：只开放 Desktop 输入框；对外控制通道与子运行仍按原规则，前台 run 进行中返回 `conversation_busy`。

时间线上，插话作为普通用户消息出现在它被读到的位置，同一 run 的回答因此分成前后两段；插话消息不提供“编辑重发”和“重新生成”，要改方向就从这次 run 的第一条消息重来。Linnkit 侧的端口合同见 `linnkit` 的 `docs/integration/mid-run-user-input.md`。

#### 3.8.1 领取结束通知

用户从界面结束记录领取时，Host 在同一 Workspace SQLite 事务中把通知写给领取记录上的原 Conversation。每个对话的待送达通知按写入顺序读取，同一送达边界可以交付多条。

- 回复起点。对话空闲或上次运行没有到达送达点时，下一次使用模型的持久化前台根运行通过 `request.fences` 携带通知。Graph 在首问之后发布 `delivery=run_start`，随初始断点提交。Host 重启或编辑重发时仍可读取待送达项。
- 运行中。整批工具结算并即将回到模型时，Graph 从 `pendingNotificationPort` 取用通知，发布 `delivery=mid_run`。同一批按工具结果、系统通知、用户插话的顺序送达。暂停后继续和交互恢复会重新装配端口。恢复本身不取通知，同批还有工具时等它们结算，直接回到模型时留到下个送达点。
- 勾选停答时，事务内确定原前台根运行。外层写入提交后，Host 复用 §5 的前台取消完成屏障停止该运行，未送达通知留到下一次回复起点。子运行共享领取的对话身份，不取用父运行的队列。
- 两处都使用持久围栏 `host-notification`。`context_injection` 事实、UI 投影、断点和送达标记在同一事务内写入。实时端等提交成功后才显示系统行。通知不增加用户发言数，不提供编辑入口。
- 发送方在 `attrs.summary` 中提供文案键和参数。实时与重载都只将摘要和送达信息投影到时间线，按当前界面语言解析。每条通知的正文以独立的 `<system-notification source="host">` 消息进入模型上下文，摘要不进入模型请求。

---

#### 3.8.2 持久送达和主控唤醒

[后台送达](../../src/app-hosts/linnya/application/conversation-delivery/README.md)处理用户选择、主控指令和系统提醒。前台工具批次只能带入 `next_step`。`when_idle` 等空闲，同一对话积压项合并到一次 Host 起轮，或随用户本次发话送达。`with_next_round` 不单独起轮，只随下一轮送达。回复起点使用持久围栏，时间线按系统通知展示真实来源。自动操作不得恢复用户停止的工作、越过审批、回答原生交互，也不得替换用户主动暂停或命令结果不明（`tool_reconciliation_required`）的断点。因模型报错或应用重启而中断时，决策答复和主控续派可以在接纳事务里取代旧断点。提交时必须核对同一个暂停运行及其停下时间。若用户已先行停止或继续，接纳撤销，消息保留待送达。见 [13 §1](./13-retry-and-resumption.md#1-先区分五种动作)。

[主控派活](../../src/app-hosts/linnya/application/conversation-delegation/README.md)使用独立对话的前台根运行。运行和审批变化触发重读，等原执行收口后按交互、审批、中断或终态登记唤醒，用户主动暂停除外。重启从未完成登记补查。主控可停止当前归本关系所有的运行，用户暂停或命令结果不明时只能由用户处理。主控停止后可改派，未送达的续派仍可起轮，收口时免发结果提醒。用户运行实际接收续派时仅在终态提醒一次，给用户的答复不计作派单结果。

决策答复和派单消息均可在单次失败或中断后起轮，连续同因仍需用户处理；被取代或被主控停掉的中断仍计入。根运行或后代的命令被拒后，续派和主控代答不能自动起轮。主控代答照常登记，等用户发话或本人答卡。仅有结果提醒时不因失败或中断自动起轮，主控换成不能担任主控的角色后也不起轮。主控角色变更影响直接派出的未转交开放卡时，发出决策卡重读信号。

被派对话由 Host 起轮时，本批有新派单就用新派单的上限，没有就沿用最近一次派单的上限。再与同批其他派单、主控代答的上限和目标当前权限分别取档位与内部数据访问权的交集。主控代答以当次运行的权限为限，只会进一步收紧。用户本人答复不附加上限。项目名额检查发生在写事务内，用户主动操作不受拦截。

## 4. HITL

### 4.1 事实由 Host 创建（[INV-03](./00-invariants.md#inv-03--事实身份只在-durable-commit-后成立)）

```text
Renderer 提交 command（runId + interactionId + toolCallId
                       + checkpointRevision + resumeToken）
   ▼
RunSupervisor.claimResume() 校验
   ▼
buildInteractionResponseIncomingEvent.ts  ← 唯一转换边界
   ▼
Host admission 附着正式 run identity → 同批次 durable commit
   ▼
RuntimeEventPublisher.publishRouted() → EventBus → 实时投影
```

Renderer **不得**在命令成功前乐观写入 submitted `tool_output`，也不得在 transport 完成 / EOF 后合成或补投 committed 事件。

请求失败后查询 active-run 并以**服务端快照**收敛（`orchestration/reconcileInteractiveRunCommandFailure.ts`）。

`FlowOrchestrator` 只负责编排 claim、persist、activate、runner dispatch，不得在编排层手写 tool output 或 interaction payload。

### 4.2 命令身份不进 read model（[INV-13](./00-invariants.md#inv-13--command-身份不能泄漏到-read-model)）

`ConversationToolInteractionSchema` 是严格判别联合：

| variant | 保存 |
|---|---|
| `active` | 当前恢复凭证（`runId` / `interactionId` / `checkpointRevision` / `resumeToken`） |
| `submitted` / `skipped` / `approved` / `modified` | **只**保存展示结果（`status` / `submittedAt` / `response`） |

`toolCallId` 属于 response command，并对应工具消息 payload 顶层的 `tool_call_id`；它不是 `interaction` variant 的字段。response command 的身份在 `claimResume()` 校验后即完成职责，**不能**继续写入 terminal message metadata。

> 教训 6：committed fact 不能由客户端补造。

---

## 5. 取消：三层屏障（[INV-32](./00-invariants.md#inv-32--取消完成是三层屏障不是-transport-状态)）

取消**不是** transport 状态。foreground cancel API 只有在**全部四项**完成后才可返回成功：

```text
1. ToolNode 取消事实写入      （执行中 + 未启动的调用都要配对 tool_output）
2. execution persistence drain
3. child parent-trace drain
4. Host finalize
```

RunSupervisor 的 `awaiting_user` / `cancelled` 控制态**本身都不满足**该条件。Host 以 execution completion promise 作为屏障：

| 时机 | 登记点 |
|---|---|
| start | admission 后立即登记 |
| resume | **claim 前**登记 |

这样 interaction incoming commit、activate 与 finalize 都落在同一屏障内。cancel 必须按精确
`runId` 读取持久 run 身份，并保留该异步查询**前后**捕获到的 completion（否则查询窗口内
新建的 completion 会漏掉）。禁止用 active-run 列表做 cancel admission：自然完成会先从
active 列表消失，这只是合法终态竞争，不是 409 冲突。

cancel response 明确区分两种结果：

| outcome | 含义 |
|---|---|
| `cancelled` | 本次命令使 run 进入 `cancelled` |
| `already_terminal` | 自然 `completed/failed` 已先发生，或 run 已经 `cancelled` |

两种成功都必须已经越过同一 Host completion 屏障。run 不存在、conversation 归属错误、
目标是 child run 或收尾失败才是命令错误；不得把这些真实错误也做成幂等成功。

真源：`src/app-hosts/linnya/adapters/flow/interactive-run/orchestration/flowExecutionCompletionRegistry.ts`。

### 5.1 Renderer 侧收尾顺序

```text
1. 按 response.terminal_status 固定真实终态，中止旧 reader
2. reconcileTerminalConversationView.ts
   ├─ 当前 conversation window 重读（reconcileTerminalConversationWindow.ts）
   └─ subrun trace invalidation
```

顺序固定，不可调换。规则：

- **只有曾经请求过的 trace** 自动重读；从未展开的继续 lazy。
- revision 刷新期间**保留旧快照**，成功后原子接纳新 durable bucket。
- 用户已切走时**不得抢占**单活跃窗口；回切走正常 history loader。
- window reconciliation 失败必须**向上报告**，且不得发布虚假 trace invalidation。
- 后台 trace 重读失败保留明确日志和可重试状态，**不得**把已终态 run 恢复为 active。

### 5.2 Renderer 禁止的三件事

1. 扫描 `loading` 工具行伪造 `cancelled` / `error` tool fact
2. 依赖已中止的 SSE 恰好送达终态
3. 用 transport 状态代替 durable truth

工具终态由 ToolNode 在抛出 `AbortError` **之前**结算（[INV-25](./00-invariants.md#inv-25--工具-batch-必须完整结算)），取消与失败的区分见 [09 §4.1](./09-tools.md)。陈旧 live loading 由 window dominance 压过（[06 §3.3](./06-read-model.md)）。

---

## 6. 跨 domain 执行态隔离（[INV-33](./00-invariants.md#inv-33--跨-domain-执行态隔离)）

聊天、Annotation、外部 Input Extension **各自持有** controller 与同步状态：

| 域 | 执行态 owner |
|---|---|
| 正文聊天 | `features/interactive-run/` |
| 编辑器批注 | `features/annotation-run/store/annotationRunExecutionStore.ts` |
| 表格 AI 填写 | 后台运行在 `features/interactive-run/`；写入权在 Editor `table-ai-mode` 与 `table-fill-write` 的会话 |
| 插件发起的对话子运行、历史隔离运行 | `features/interactive-run/`，没有另外的执行态 |

Conversation 宿主只通过**窄 contract** 聚合展示与取消能力。任何 feature 编排不得直接改写另一个 feature 的 store 内部状态。

`store/executionState.ts` 只保存不属于任何一次运行的错误提示（例如发送前校验），不保存运行状态，也不提供取消。

写入对话的批注（默认）、表格 AI 填写、插件发起的子运行和历史隔离运行，在 Host 侧都是该对话的前台运行，只有一条取消路径：按运行编号调用 `cancelInteractiveRun`。发起方用 `cancelInteractiveRunStartedBy` 只停自己那一次；它与输入区停止同时发生时合并成一条取消命令。非正文入口统一经 `services/orchestration/invokeForegroundRun.ts` 登记、收尾，不直接断开连接来“取消”。

批注和表格填写还会写回编辑器，所以两件事分开持有：

- **后台运行**的登记、取消和断线对账使用 `features/interactive-run/` 的公开动作，与正文同一条路。只断开本地连接停不下后台：旧的一次会继续请求模型并写进对话，还会占住前台位置，让新的一次被 Host 拒绝。
- **能否写回编辑器**由各自的 owner 持有（批注是 `annotationRunExecutionStore`，表格见 [Table Fill Workflow](../../apps/renderer/app/workflows/table-fill/README.md)），停止或换新一次时立即收回，不等后台收口。

| 场景 | 批注运行怎样处理 |
|---|---|
| 换新一次（含旧的属于另一个对话） | 先按运行编号取消旧的并等它收口，再开始新的；取消失败则保留旧的身份、报错，不开始新的一次 |
| 用户点停止 | 走前台运行取消；运行编号还没到时保持连接等它，不先断开 |
| 关闭文档或切走 | 编辑器销毁后不再写回；运行按 §1 继续，结果留在对话里，可在对话中停止 |
| 删除对话 | Host 先停下全部运行，再由前端丢弃本地状态、断开连接 |

对话里正在进行的是正文回复时，批注不取消它，本次批注报错结束。

Annotation 的 `persistToConversation=false` 必须显式发送 `persist=false`：不物化会话、不注入消息投影端口、不等待 ack（[02 §7.2](./02-event-pipeline.md)）。

---

## 7. 会话入口与 agent 选择

> **命名更正（[INV-55](./00-invariants.md#inv-55-workflow-product)）**：本节描述的机制是 **agent 选择**，不是 workflow。PPT / 研究是注册的 `AgentDefinition`，`promptKey` 只是 Host 内部的 registry 查找键。选择器本身不定义步骤图；选中的 Agent 可以调用 `subagent`，其生命周期仍由正式 child-run owner 管理。`workflow` 一词保留给可注册、可配置的显式工作流产品。

正式链路只有一条：

```text
plugin contribution agentId
  → applyConversationAgentChoice
  → Host selected-agent mutation
  → SQLite conversations.selected_agent_id
  → history list / metadata reload
  → Conversation.selectedAgentId
  → request selected_agent_id
  → Host admitConversationAgentChoice
  → 按 AgentDefinition.id 精确查找
  → 内部 promptKey
```

- **产品身份单一**：插件、Renderer、跨端 DTO 与 SQLite 共同使用 `AgentDefinition.id`；`promptKey` 只在 Host admission 之后成为单次执行的内部路由键，不进 read model、metadata 或 agent-choice contribution。
- **读取合同里默认 Agent 只有 null 一种写法**：旧数据（例如 CLI 的 `send --agent default`）曾把默认 Agent 的 ID `default` 字面量写进 `selected_agent_id`，它与未选择等价。SQLite 读取边界经 `readConversationSelectedAgentId` 归一一次，历史列表、元数据与其他读取方都拿到 null；Renderer 不识别字面量，也不据此显示“Agent 已不可用”。已不可用的注册表 ID 仍原样返回。
- **原子正式化**：空白草稿选择 agent 时，Host 在同一事务内正式化 conversation 并写入 `selected_agent_id`；清空空白草稿不凭空创建会话。
- **先持久化后提交 read model**：Renderer 只有在 Host mutation 成功后才更新目标 conversation；失败保留原选择，不做乐观写入或 fallback。
- **会话 ID 一次性捕获**：编排在用户动作发起时捕获 `conversationId` 与 `projectId`，任何 `await` 之后只能按该身份提交结果，禁止重读 `activeConversation`（[INV-31](./00-invariants.md#inv-31--请求--流实例作用域并发模型)）。
- **失败显式**：未知或停用的 agent 返回协议错误，不退回默认 agent。只有会话本来没有选择时，Host 才按默认 agent 规则执行。
- **合法例外**：批注、表格填充等内部 Agent 和 subrun worker 可以使用内部 `promptKey`；它们不是会话级 agent 选择，不得写回 `selected_agent_id` 或 Conversation metadata。

研究入口保留 `research_v1` 身份。新根运行由主模型在普通 Conversation 中报告进展、维护
TaskState、委派独立 child 并判断交付；TaskState 是模型的工作记录，不是调度或通过事实。
局部委派复用标准 `subagent` 过程与完整详情，`complete_research` 只核对正式产物依赖和版本并
提供文件导航，不认证文章质量。旧 `research_run` 的历史与已接纳恢复继续使用原 descriptor；
不能把旧暂停任务改造成新的主模型运行。

---

## 8. 禁止清单

| # | 禁止 | 正确做法 |
|---|---|---|
| 1 | 用 `v-show` 保留 Host | `v-if`/`v-else` 原子互斥（§2） |
| 2 | 把组件实例当 runtime owner | store 按 conversation 续跑（§2.1） |
| 3 | 常驻隐藏 DOM 保投影 | 资源跟随真实挂载周期（§2.2） |
| 4 | 让 pending commit 参与 DOM 决策 | 两者解耦（§2.2） |
| 5 | 侧栏切换取消 run / 清投影 | 导航不是 Runtime 事件（§1） |
| 6 | `awaiting_user` 当成空闲 | 仍为 busy（§3.2） |
| 7 | 从 `awaiting_user` 反推无 transport | 查 completion registry（§3.3） |
| 8 | 前端伪造 RuntimeEvent error / run 终态 | transport failure 只是 transport（§3.4） |
| 9 | 乐观写入 submitted `tool_output` | 等 Host committed fact（§4.1） |
| 10 | terminal variant 保留 resumeToken | 只保存展示结果（§4.2） |
| 11 | cancel 在控制态变更后就返回成功 | 四项屏障全完成（§5） |
| 12 | 扫描 loading 行伪造 cancelled | ToolNode 结算 + window dominance（§5.2） |
| 13 | 取消收尾抢占已切走的窗口 | 让位给 history loader（§5.1） |
| 14 | 跨 feature 直改对方 store | 窄 contract（§6） |
| 15 | `await` 后重读 `activeConversation` | 一次性捕获 ID（§7） |
| 16 | 在 Conversation metadata 或 contribution 中保存 `promptKey` | `selected_agent_id` + Host admission（§7） |
| 17 | reader 未释放就查询 active run，或用延时轮询终态 | teardown 后按 exact run 读取 settlement barrier（§3.5） |
