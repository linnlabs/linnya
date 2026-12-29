# ConversationView

> **全链路权威规范**：[`docs/conversation-platform/`](../../../../../../docs/conversation-platform/README.md)。不变量以 [`00-invariants.md`](../../../../../../docs/conversation-platform/00-invariants.md) 的 `INV-nn` 为准；本文是实现级说明，冲突时以规范为准。

本目录负责把当前消息窗口投影成 `visual-row`、由 TanStack Virtual 计算 placement，并承接产品滚动意图、历史分页和窗口内 timeline 位置。共享行 DOM、轮次间距与 leaf 展示已经抽到 [`../messageCanvas/`](../messageCanvas/README.md)；历史数据加载属于 `message-window/`，全会话 timeline 索引与换窗导航属于 `features/timeline/`。

## 首次挂载

项目和助手的空对话都同步创建真正的输入框。输入框的 Tiptap 与 ProseMirror 核心随工作区加载，文档专用的数学、代码高亮与 Markdown 转换扩展由各自使用方加载，分块规则见根目录的 Vite 配置。

非空对话首次挂载 ConversationHost 时，历史读取和消息视图加载并行。输入框与滚动视口先挂载，正文沿用历史骨架。主时间线和子运行详情通过同一入口加载，整行消息、Markdown 和估高一起就绪，避免虚拟列表先量到空行。后续打开复用组件定义，按会话身份创建实例。Host 通过子运行的 navigation 入口同步接入导航与底栏，避免在热路径上载入子运行详情和消息估高器。

### 消息入场

主区和右侧对话栏遵循同一条规则。打开、切换或恢复对话时，已有内容直接显示。只有当前对话里新发出的消息、新调用的工具和新生成的内容，才按消息 ID 上浮一次。流式续写、工具返回、翻页、展开历史过程和虚拟行重新挂载都不重播。运行状态和文字逐段淡入各自独立。

空对话还没有 Host，首条消息到达后才挂载视图。因此从输入框所在的 Surface 开始观察[实时消息](../../history/README.md#数据边界)，由 ConversationView 向消息行提供入场端口。打开时已有的实时消息只作为比较起点。历史窗口会异步回填，不能从合并后的列表推断新增。

## 责任边界

- 输入：`ConversationHost` 提供的消息合成视图、窗口游标、加载状态和滚动宿主。
- 输出：当前窗口的 visual-row、TanStack placement，以及落底、分页、timeline 定位事件。
- 不负责：SSE 解析、事件投影、窗口网络请求、全量 turn index、共享 visual-row DOM 与 Markdown leaf 渲染。

`ConversationView.vue` 只做响应式接线和 UI 事件转发。归组、估高、分页规则与滚动模式判断分别留在 `logic/`、`utils/` 和 `functions/`，不能重新塞回 SFC。

独立 View 和外部 Host 的 OverlayScrollbars 都对尺寸事件使用 120ms quiet window、360ms 最长等待，避免连续拖动侧栏时逐帧切换 overflow 并强制重算消息子树样式。内容变更与显式滚动更新保持独立，不暂停消息显示、真实布局或 TanStack 的滚动所有权。完整 App 的快速拖动回归见 `scripts/e2e/conversation-navigation/sidebar-resize-scenario.mjs`。

## 目录

```text
conversationView/
├── conversationViews.ts
├── components/
│   ├── ConversationHistorySkeleton.vue
│   └── VirtualConversationCanvas.vue
├── composables/
│   ├── useConversationViews.ts
│   ├── useAppendOnlyConversationVisualRows.ts
│   ├── useSettledConversationContentWidth.ts
│   ├── useTanstackConversationVirtualizer.ts
│   ├── useStreamingScrollGlide.ts
│   ├── useConversationScrollController.ts
│   ├── useUserScrollGesture.ts
│   ├── useConversationTimelinePositions.ts
│   ├── useTimelineLayoutReserveAnimation.ts
│   ├── useConversationVirtualizerGeometry.ts
│   ├── useConversationFooterMaskLayout.ts
│   └── useMessageEntryAnimation.ts
├── functions/
│   ├── historyBackfillPolicy.ts
│   ├── removalViewportAnchor.ts
│   ├── conversationContentWidth.ts
│   ├── scrollPositionController.ts
│   ├── conversationVirtualizerGeometry.ts
│   └── timelineLayoutReserve.ts
├── logic/
│   ├── appendOnlyConversationVisualRowsBuilder.ts
│   ├── conversationVisualRowProjection.ts
│   ├── projectConversationVisualRows.ts
│   ├── messageEntryAnimationLedger.ts
│   └── types.ts
└── utils/
    ├── contentHeightEstimator.ts
    ├── estimationRegistry.ts
    └── resolveScrollContainer.ts
```

## 数据流

```text
window rows + live messages
  -> selectors 合成 activeMessages
  -> useAppendOnlyConversationVisualRows（消息行）
  -> features/turn-work-fold 的 useTurnWorkFoldRows（终态折叠投影）
  -> features/decision-cards 的 useDecisionCardRows（决策卡插到所属运行的末尾）
  -> ConversationVisualRow[]
  -> useTanstackConversationVirtualizer
  -> VirtualConversationCanvas（只适配 placement / measureElement）
  -> ../messageCanvas/ConversationMessageCanvas
  -> ConversationVisualRow / Message / 折叠行 / actions / 运行状态行
```

终态折叠在增量 builder 之后套一层投影：builder 只产出消息行，折叠投影按轮次插入或去掉折叠行、隐去过程行，
内容没变的行沿用原对象。折叠与展开会让视口里的行消失，`useTanstackConversationVirtualizer` 在非吸底模式下用
`functions/removalViewportAnchor.ts` 记下被删行之后第一条保留行的位置，测量后恢复，正在读的回答不会跳动。
时间线索引、`scrollToMessage` 仍读未折叠的消息行。

`ConversationVisualRow` 是消息画布的唯一展示 item，粒度为一条可见 message（`kind: 'message'`），主时间线另有终态折叠行（`kind: 'turn-work-fold'`）和[决策卡](../../features/decision-cards/README.md)行（`kind: 'decision-cards'`）。主时间线把它作为唯一虚拟 item；Subrun 详情把它作为普通文档流 row。每行携带稳定 `key`、`visualTurnId`、turn 边界、估高和 bounded 标记。父工具下的 subrun collection 属于工具消息 leaf，内部展开由 `SubrunCard/UiCardGroup` 自己管理，不提升为额外顶层 visual-row。

TanStack 仍是主时间线几何的唯一 owner。`VirtualConversationCanvas` 只能把 visible item 转成 placement，不能复制共享 row 模板；`ConversationMessageCanvas` 只接收 placement，不能 import TanStack 或写滚动位置。Subrun 详情不需要虚拟化，也不得因此绕开共享 row、直接循环 `Message.vue` 或另加统一消息 `gap`。

`visualTurnId` 的唯一 owner 是 `packages/schemas/src/conversation/visual-turn-identity.ts`。完整视觉轮次从可见 user message ID 派生；历史窗口从 assistant 中段开始时使用 partial visual turn。Runtime `turn_id` 只属于执行和引用关联，禁止 visual-row、timeline、位置上报或 virtualizer 读取它、比较它或把它作为 fallback。

增量 builder 复用统一可见性规则：尾部 append 与流式尾消息更新只处理尾行；prepend、truncate、edit replay 才因语义结构变化全量重建。宽度不是消息语义；当前阶段仅在真实消息列宽度稳定后触发一次全窗口重新估高，后续应在有 profiling 收益时再把 geometry estimate 完全移出 row projection。禁止恢复 turn 级二次投影、顶层 task-step 分组或在流式 chunk 上全量 Markdown parse。

`useSettledConversationContentWidth` 观察真实 `.messages-container`，初次挂载立即提交；连续 sidebar、窗口、pane 或 timeline resize 只覆盖 pending width，120ms quiet window 后才提交最终整像素宽度。不得恢复 outer width + CSS 变量的重复布局推算，也不得监听 App sidebar 事件。完成态 Thought 的初始 DOM 是折叠壳，估高固定使用 `registry.message.min`，禁止读取或解析正文；用户展开后继续由当前 row 的 `measureElement` 接管真实高度。

未完成 Thought 与 Answer 的 Markdown DOM 会在 active run 中持续增长。主内容区仍平滑改变
真实宽度；同一个宽度协调器通过 `ConversationRenderSchedulingPort` 发布“内容列正在连续
resize”，Markdown 调度器在该窗口只缓存最新正文，不解析、不提交 AST，quiet window 后
一次追平。该端口不暴露 Sidebar、Pane 或 AppLayout 来源，不能反向监听 app 事件。

流式 Markdown 每次解析后按顶层 block 对比 `type + raw`。仅在正文 append-only 时复用已封口
节点 identity，稳定 block 由独立组件边界跳过 patch，仍在增长或被重新解释的尾块正常更新；
编辑、重试替换等非追加更新必须完整使用新 AST，不能复用旧节点掩盖语义变化。

## 虚拟滚动合同

TanStack Virtual 是位置与测量的唯一执行者：

- `anchorTo: 'end'` 负责头插旧页后的稳定 key 归位，`followOnAppend` 负责尾部追加。
- 每个 visual row 直接接 `measureElement`；不得恢复每 item ResizeObserver、手写 spacer 或第二套测量缓存。
- Desktop 使用原生 `scrollend` 接纳滚动结束时的真实位置。首测缩短画布会触发浏览器位置钳位；不得使用缓存旧 offset 的延迟结束通知，否则可能在落底后重新把可见范围推到末行，造成上方空白。Spike 与动态尺寸门禁保持同一配置。
- settled width 提交必须作为一次 virtualizer 事务：新估高写入前同步捕获当前 `follow-bottom` 意图或首个可见稳定 row key + row 内偏移，使用 TanStack 公开 `measure()` 失效旧 estimate，画布高度提交后再通过公开 `scrollToEnd()` / `scrollToOffset()` 恢复同一视口。不得访问 `measurementsCache` / `itemSizeCache` 私有状态进行写入，也不得直接修改 DOM `scrollTop`。
- 始终只补偿完整位于视口上方的尺寸修正，即 `item.end <= scrollOffset`；真实尺寸相对估高的残差不能因 prepend 被吞掉。
- 检测到旧首 key 被头插后移时开启 prepend render transaction：scroll bridge 合并 `anchorTo` 目标与同批尺寸残差，Vue patch 后一次写入 DOM。禁止用固定 rAF 数量猜测画布提交时机。
- streaming 时末三行常驻，保证尾部增量 DOM 不被窗口裁掉。
- `scrollMargin` 来自真实滚动原点到画布顶部的几何；sticky footer 与内容 padding 进入 `scrollEndThreshold`，最后一行 tail 已属于 virtual row 实测高度，禁止再次累计。
- 生成期 waiting 只作为 trailing status 传给共享 message canvas，由最后一个 turn-end row 的单一 tail region 持有。通用图标、工具自带 loading 与 answer actions 的显隐不能改变 tail 高度；run terminal 后只释放 waiting ownership，有回答操作时 row tail 继续保留。

`useConversationScrollController` 只维护产品意图：`follow-bottom`、`anchored`、`free`。它不直接修改 `scrollTop`。发送、编辑重发和重新生成必须由编排显式确保真实尾窗后再提交落底意图，禁止根据“末条消息是 user”猜测。决策卡定位同样复用该控制器与 TanStack 虚拟列表的同一逐帧滚动校验（`scrollToDecisionCard`）：取消待执行的初始落底、切入 `free`，卡片已完整落在可视区内（扣除底部 sticky 输入区）则不滚动，否则滚到所在行并留出顶部正常间距，行落定后按卡片实测顶边修正一次。

`hasMoreAfter=true` 表示当前底部是假底，即使处于 `follow-bottom` 也必须允许 `loadAfter`。时间轴、决策卡定位与“回到底部”共用 Host 的导航代次，before/after backfill 从发起请求到滚动实际落定全程暂停。回底仍直接读取 80 条尾页，不逐页遍历历史；控制器先设置 follow-bottom，再由 virtualizer 完成测高后的定位。连续点击、切换会话、关闭 pane 或另一种导航会取消旧请求和定位；迟到响应不得覆盖当前窗口，旧任务也不得解除新任务的分页锁。

### 流式视觉跟随

真实滚动仍由 TanStack 和 `vueVirtualizerScrollBridge` 执行；bridge 在 DOM 写入后同步通知
`useStreamingScrollGlide` 实际增量与归因。视觉层只吸收流式正向尺寸修正，不能把显式导航、
prepend 或收缩当作新增正文。延迟的 `scroll` 事件只用于撤销外部滚动上的残余动画，不能追加补偿；
否则 ResizeObserver 后提交滚动的那一帧已经向上跳，下一帧才被拉回。

`.messages-container` 是未变换的测量原点及纵向 overflow clip 边界，内层独立承担动画。
transform 会影响 `getBoundingClientRect()` 和滚动溢出区域，所以不能变换测量原点，也不能
让内层动画扩张 `scrollHeight`。结束且布局不再变化时余动画自然落定；收尾布局变化、离开跟随、连续宽度变化、手势和隐藏时让位。

运行 `node scripts/e2e/conversation-streaming/run-scroll-glide.mjs` 可在独立 Electron profile 中
复演连续增高、停止、收缩和主动滚动。该 gate 使用正式 virtualizer、bridge、geometry 和 glide，
同时在滚动提交与 rAF 取样，验证阅读锚点不反向、测量原点稳定、动画不扩张滚动范围；
覆盖有/无 sticky footer，不访问用户数据库或模型。仅采 rAF 会漏掉先跳后拉回的中间提交。
文字淡入、Markdown 重解释与最终内容完整性继续由 stream renderer 测试覆盖。

## Timeline 接口

本目录只上报当前窗口内 `isTurnStart` 行的实测位置，并按稳定 `visualTurnId` 定位。全会话 marker 来自 `features/timeline/` 的 `/turns` index；目标不在当前窗口时，由 Host 执行 `loadAround -> waitForTimelineVisualTurnMounted -> scrollToVisualTurn`。

`scrollToVisualTurn` / `scrollToEndAndWait` 是异步稳定合同：动态测高期间持续按 key 重解析 index，轮次目标 offset 连续稳定且误差小于 1px 才成功；回底以连续贴住实际底部为完成条件，允许流式内容继续增长。禁止以固定数量的 `nextTick` 或 rAF 代替目标挂载和测量完成条件。

## UI 不变量

- 空态与消息态由 `ConversationChatSurface` 使用 `v-if/v-else` 原子互斥。`ConversationHost` 不是 projection runtime owner，进入 `draft / ready-empty` 时应完整卸载；后台会话继续生成由 conversation-scoped reducer 保证，禁止用 `v-show` 常驻隐藏 Host。`ConversationEmptyState` 是 `ConversationView` 既有空态与右侧 footer 草稿共用的纯视觉组件；右侧 composer 由 Surface 的底部 footer 持有，但仍使用与主区一致的 regular 输入框规格，不能为了输入框位置复活空 Host 或切换视觉密度。
- OverlayScrollbars、virtualizer、Timeline Teleport 和 observers 只在其真实宿主挂载期间存活。共享滚动 composable 的 `onBeforeUnmount` 负责先销毁第三方 DOM 接管；业务 watcher 只能请求 update，不能把滚动实例生命周期与后台 projection commit 绑定。
- 滚动条贯穿整个对话宿主，包括输入框所在高度。
- 内容可以滚入 sticky footer 背后，再由 footer mask 渐隐。
- leaf 组件树由 `Message`、工具卡、SubrunCard 等既有组件负责；虚拟化层不得复制或改写 leaf 渲染。
- 普通回答与表格自然增高；只有 bash 这类无界流式输出使用 row 内 bounded 滚动。
- 无尺寸存量图片保留 600x400 上限的有界 fallback；带 `result.media` 尺寸的新图按真实比例预留。

## 排障顺序

滚动或分页异常先核对：真实 scroll element、controller mode、`isPrepending` 窗口、navigation lock、TanStack `scrollOffset/measurementsCache`。不要通过额外 `scrollTop` 写入、MutationObserver 吸底或延长随意帧数掩盖问题。

渲染项异常先核对：消息可见性、visual-row 投影边界和稳定 key。需要独立上下文的过程必须进入父工具的 subrun collection，禁止重新增加业务专用顶层 row 类型。

若异常涉及切换会话、新草稿、错误通知或流式 terminal 时序，先运行 `pnpm run test:conversation-navigation:electron` 并查看捕获到的第一个 `Runtime.exceptionThrown`。`nextSibling`、`subTree`、`emitsOptions` 等错误常是前一轮 patch 中断后的级联结果，不应直接在报错行增加空值判断。

输入框未配置模型时，磨砂玻璃遮罩盖住整个输入框，底栏（加号、命令档位、模型选择、发送）也在玻璃下面，
点任意位置都进入模型设置。验收需要操作输入框时先登记一个模型，让遮罩按产品规则消失，不把底栏抬到玻璃之上；
`pnpm run test:conversation-command-permissions:electron` 在登记前检查底栏被遮罩盖住。

输入框未配置模型时的边框装饰由 model-setup track 的 `overflow: clip` 约束。CSS mask 只约束绘制，
不能单独阻止旋转光场扩张祖先 scrollHeight；不能通过反复滚到底补偿装饰造成的虚假滚动范围。
