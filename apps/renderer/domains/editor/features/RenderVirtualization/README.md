# RenderVirtualization

`RenderVirtualization` 是 Editor 的 RootBlock 渲染虚拟化能力。它解决的是超长文档里 ProseMirror / Tiptap 为每个块都创建完整 ViewDesc 子树导致的首开、滚动和 pending 投影卡顿。

一句话心智模型：

> 文档是真相，渲染是窗口。

ProseMirror doc 始终完整；虚拟化只发生在 NodeView 渲染层。离屏 rootBlock 会被渲染成无 `contentDOM` 的 placeholder，进入窗口后 hydrate 成原生 `RootBlockDomNodeView`，正文仍由 ProseMirror 渲染进 `contentDOM`。普通小文档继续走 Vue `BlockView`；原生 `RootBlockShellView` 只保留给非虚拟化 Shell 压测路径，不能作为大文档的正常编辑主路线。

## 目标

- 10000 块文档首开不全量创建内部内容子树。
- 10000 pending 文档只全量保留 canonical 数据，不全量投影 `revisionMark`。
- 滚动、跳转、查找、批注定位、Revision Accept/Reject 在进入块内部前统一 hydrate。
- 所有渲染事务都不进入 undo history，也不触发用户级块删除/重建副作用。

## 分层

当前模块按四类职责拆分：

- `state/`：ProseMirror plugin、height cache、NodeView lifecycle、KeepAlive 租约。
- `runtime/`：RootBlock runtime registry。它只暴露非响应式 action-time handle，是阶段 2 裸 DOM RootBlock NodeView 和阶段 3 BlockChrome 中央化的显式端口。
- `view/`：placeholder / hydrated render mode 解析和占位 NodeView。
- `controller/`：输入事件、窗口规划、提交、滚动 handshake、键盘预水合。
- `policy/`：是否启用虚拟化的阈值和策略。
- `integration/`：跨层集成测试模块，验证 Engine snapshot、runtime registry、Host target、viewportTracker 和 cleanup 的组合行为。
- `testing/`：测试专用适配器。这里只能承载 legacy / harness 边界，不能被生产路径 import。

## Public API 边界

`features/RenderVirtualization/index.ts` 是对外公开入口，只暴露稳定、窄小、可组合的能力：

- Engine 与 snapshot：`createRenderVirtualizationEngine`、`RenderVirtualizationEngineSnapshot`。
- 交互前水合：scroll / selection / keyboard handshake。
- keep-alive 租约入口：Vue lease、显式 `KeepAlivePort`、语义化 command helper、NodeView / position keep-alive。
- 已挂载根块的定位外壳：`getMountedRootBlockElement` 只供几何查询，包括带批注的占位。不能用于读取正文或替代交互前的水合。
- runtime handle 只读端口：按 owner 查询 hydrated handle、订阅 runtime target 变化。
- transaction 观察窄口：判断一个 transaction 是否携带 RenderVirtualization meta。
- 关闭和恢复阅读位置时，通过 `readPlaceholderLayout` 和 `initializePlaceholderHeight` 交接当前编辑器根上的共享估高及确定它时的排版条件。首次布局时，未知块的 CSS 高度和本次新建的高度缓存必须使用同一个初值。输入锁生效期间无法靠坐标命中正文，深处阅读位置依赖累计高度来决定装入哪一段。重开仍要测量当前窗口。同版同宽且阅读排版一致时，保留未测块的共享估高，避免深处的少量表格改变整篇尺度。逐块实测优先。版次、可用宽度、字体、字号或行高变化时，首批测量可重新确定共享估高。
- 排版整体变化时保持视口：`preserveViewportDuringRelayout` 记下视口中间那一块，等调用方让新排版生效后重测已渲染窗口、把那一块放回原位；停在文首时保持文首。阅读字号、字体切换使用它。

`features/RenderVirtualization/internal.ts` 是内部兼容出口，只允许 app wiring、压测诊断、当前 feature 内测试使用。它可以暴露 plugin key、plugin state、registry register/reset、NodeView factory、height cache registry 等写能力。业务 feature 不能 import `internal.ts`，也不能直接读取 `renderVirtualizationPluginKey` 或 `getRenderVirtualizationState`。

当前边界由两类静态测试固化：

- `renderVirtualizationExports.static-guard.test.ts`：确保 public root 不重新导出内部写能力。
- `renderVirtualizationImportBoundary.static-guard.test.ts`：确保普通 editor 业务模块不能 import `RenderVirtualization/internal`，也不能绕过 `KeepAlivePort` 直接使用 raw DOM keep-alive event。

如果新增业务确实需要虚拟化信息，优先补一个更窄的 public contract，而不是放宽 `index.ts` 或绕进 `internal.ts`。

核心链路：

```mermaid
flowchart LR
  A["viewportTracker / keepAlive / keyboard / handshake"] --> B["renderWindowPlanner"]
  B --> C["renderWindowCommitFlow"]
  C --> D["renderVirtualizationPlugin"]
  D --> E["RootBlock NodeView"]
  E --> F["离屏 PlaceholderShellView"]
  E --> G["入屏 RootBlockDomNodeView"]
  E --> H["非虚拟化压测 RootBlockShellView"]
```

## 事实源

`renderVirtualizationPlugin` 是 hydrated / pinned / selection block 的提交事实源。Engine 可以规划窗口，但不能长期维护另一份“我认为已 hydrate”的状态。

`virtualRootBlockRendering` 是全局能力开关；`virtualRootBlockRenderingActive` 和 `largeDocumentShellModeActive` 是 editor-scoped 运行态。新增主路径必须通过 `shouldUseVirtualRootBlockRenderingForOwner(editor)` / `shouldUseRootBlockShellForOwner(editor)` 读取运行态，并在文档加载或压测注入时用对应 owner setter 写入。无 owner 的全局读写只保留给 DevTools 观察和少量 legacy 测试，不能再作为新功能入口；生产路径也不能再调用无 owner runtime setter。

业务模块只消费 `RenderVirtualizationEngineSnapshot`：

- `visibleBlockIds`：engine 本次规划的窗口。
- `hydratedBlockIds`：从 plugin state 读回后确认真实已 hydrate 的窗口块。
- `pinnedBlockIds`：从 plugin state 读回后确认仍被 keep-alive 租约保活的块。
- `viewportTop / viewportBottom / totalEstimatedHeight`：诊断和滚动窗口信息。

Revision、Annotation、toolbar 不能自己监听滚动、全量扫 DOM 或用 `elementsFromPoint` 判断窗口。需要进入块内部时，必须通过公开 handshake API。

## 窗口规划

方向键按下时仍同步装入即将进入的占位块。若无需装入，等待选区更新或实际滚动再规划窗口，避免在浏览器移动光标与 ProseMirror 接收选区之间改写视图。回车等结构编辑保留按键刷新。鼠标选区交给 `prosemirror-view` 管理。真实桌面回归应分别核对点击和每次按键后的浏览器选区、编辑器选区及保存重开的位置。

窗口规划由 `renderWindowPlanner.ts` 和 `renderWindowMath.ts` 完成：

- 单点锚定和停稳纠偏复用 `rootBlockViewportSnapshot` 的命中规则。最上层元素直接命中本编辑器有效根块时只读这一层。浮层遮挡、命中其它编辑器或空身份时，仍按从上到下的顺序查找本篇正文，不改变采样点和块顺序。
- 普通滚动由锚点反推旧窗口起点，逐项确认连续 ID 后复用边界。重排、删块或窗口不连续时按当前文档顺序一次查找，只收集旧窗口仍存在的块。装饰按现有位置索引排列，连续的根块从同一个父节点顺序取得，跨过空档或遇到独立保活块时重新定位。两者都只在这次计算中保存窗口大小的临时数据。
- 普通滚动以视口单点命中的根块为锚点。锚点到窗口两端通常各留约三分之一窗口。安全区内复用原窗口，移出后平移到能恢复余量的位置，并尽量一次预取 16 块。小窗口按两端余量之间的可用空间缩小批次。窗口变大时先向滚动方向扩展，保留交集，仅提交进出窗口的差集。
- `BlockHeightCache` 负责占位、总高度估算和 DOM 未命中时的窗口选择。在文首，起点已知，直接取按平均高度计算的窗口容量，避免先扫描全文再把首批已挂载正文截短。离开文首后未命中才按逐块高度定位。
- 原生滚动条连续移动时只记录位置。停在某处仍按住鼠标时，按普通原生滚动路径预览该处正文，松手或窗口失焦后再做一次停止纠偏。
- 普通滚轮和触控板滚动走单点 DOM anchor。纠偏后只抑制累计位移不到半屏的滚动回声，达到半屏就恢复逐帧选窗，避免等到三屏才开始补正文。停稳后仍用 `scroll-correction` 多点采样。
- `viewportTracker` 只负责把滚动输入合并成 typed reason。即使是远距离跳转，也交给 Engine 在下一帧刷新，不在滚动回调里同步采样、提交事务或测高。
- 停稳纠偏与外部 `editor-scroll` 的多点采样沿用原有行列顺序和中位块。根块在文档流中纵向排列，落在刚命中的同一外壳内部的采样点可跳过，边界、未命中或超出外壳范围时继续探测。业务模块不能重复采样。
- `renderVirtualizationConstants.ts` 中，每侧预取取 `0.75` 屏与 `1440px` 的较大值。窗口按视口加两侧预取距离除以平均块高，再留 25% 余量，默认限制在 32–96 块。

调参依据来自 864px 高的混排视口。每屏约 14 块，原先 900px 预取下的窗口约 50 块，16% 的边缘余量只够放下锚点到视口边界的半屏。连续滚动 900px 前需要在这一侧再留约一屏。扩大预取后通常有约 65–70 块，三分之一约 22 块。每次预取约一屏能减少逐块替换引起的相邻样式重算。调参时同时检查连续小步、整屏滚轮、反向和停稳后的可见正文。

首开从文首装入，切回时围绕记录的阅读块装入首批正文。所有离屏块保持单独的定位外壳和高度，保证 ProseMirror 位置与块 ID 的对应。只有带持久化批注的占位需要内层 `.root-block` 供批注面板测量，创建与编辑中的批注仍由保活协议管理。

换窗时替换少量兄弟元素也会让 Chromium 重新匹配相邻规则的全部右侧候选。普通空壳通过 border-box 最小高度保留整块空间，五档字号下普通段前留白至多 15px，小于实测高度下限 24px 和自适应估高下限 32px，空壳内部没有内容需要向下偏移。因此仅保留它作为前一块的类型信息。以下占位继续参与段前留白计算，复用壳时同步更新 `root-block-spaced`。

- 标题的节前留白可超过估高。
- 带批注的占位有实际定位元素。
- 图片、图表等块有独立估高规则，不受普通段落的估高下限约束。

调整字号、间距下限或新增壳内元素时，需重新核对离屏几何和回到原阅读位置的行为。

高度缓存有两个概念：

- placeholder 自身高度：写给占位 DOM 的 `minHeight`，包含块前排版 padding。
- layout 高度：元素高度 + marginTop + marginBottom，用于滚动窗口坐标系。
- 未测量块不会永远使用固定 `120px`，高度缓存会在样本数足够后用已测量块的保守平均值作为未知块默认高度，减少中段/底部停止纠偏时的跳动。
- 自适应未知高度的下限不能高于短文本块的真实高度量级；当前压到 `32px`，是为了避免 5000+ 纯文本文档在首屏采样后仍以 `48px` 估算所有未知块，导致总高度持续偏大、滚动条回弹。

当前正式 RootBlock 间距使用内部 padding，margin 为零，因此测量高度已经包含排版留白。
高度缓存仍区分元素与 layout 高度以接纳显式 margin 测量；不得在测量结果外再次加一份块间距。
所有 NodeView（包括无 contentDOM 的 placeholder）通过共享 DOM contract 投影内容类型、标题级别和列表类型，
CSS 只根据这些外壳属性决定相邻块间隔，不依赖入屏后才存在的标题/列表内容。

## 提交协议

所有写入 `renderVirtualizationPlugin` 的 transaction 都必须走 `renderWindowCommitter.ts`：

- 统一设置 `renderVirtualizationPluginKey` meta。
- 统一标记 ephemeral transaction / `addToHistory=false`。
- 统一通过 `shared/adapters/tiptapVueReactiveState.ts` 同步 `@tiptap/vue-3` 的内部 state；不要在新的调用点直接读取或写入 `editor.reactiveState`。
- 禁止业务模块直接手搓 plugin meta。

`renderWindowCommitFlow.ts` 负责：

1. 启用 plugin。
2. 提交 hydrate/dehydrate/pin/unpin。
3. 在 DOM sample 路径保持视觉锚点。
4. 从 plugin state 读回真实 hydrated 集合。

纠偏等需要测高的提交只同步测量本次新增 hydrate 的块。header、图片、表格等后续布局变化通过显式 `remeasureHydratedWindow(...)` 或后续刷新回写高度缓存。

direct-state 首开是例外：前几个 hydrated rootBlock 已经来自初始 plugin state，`file-content-loaded` 刷新时可能没有“本次新增 hydrate”。这时必须测量当前 hydrated window 来 seed `BlockHeightCache`，测高通过当前 editor 的 NodeView 生命周期表按 ID 取已挂载的块。同种占位视图换用另一个块 ID 时，先在本编辑器注销旧 ID，再以新 ID 登记。首次装载与恢复滚动在同一帧时保留装载测高，用编辑器根上的 `--editor-placeholder-height` 一次更新所有未知高度。已测量或有单独规格的块使用行内高度。写回后再补偿阅读锚点。否则未知 placeholder 会以默认 `120px` 起跑，滚动过程中再塌到真实均值，表现为滚动条回弹、不跟手和自动滚动追逐变化中的 `maxScrollTop`。

文件刚装入且视口在文首时，沿用上次估高只为覆盖当前可见区及余量。屏外预装沿用首次打开的块数预算，避免短段复开时多装一批视口之外的表格，又用不同样本改写整篇占位高度。若高窗口需要更多短段，优先覆盖可见区。文档总高、深处恢复和后续滚动仍按本篇高度规划。

普通原生滚动期间不能持续把路过块写入 `BlockHeightCache`。拖动滚动条时如果逐块回写真实高度，`scrollHeight` 会边拖边变化，用户看到的就是滚动条慢一拍、越拖越偏、松手后又被拉回。普通滚动热路径只负责换窗；真实高度测量留给首开 seed、跳转 / 纠偏、editor 主动滚动等需要锚点修正的路径。

原生滚动条连续移动时不能逐次换窗。占位和正文的实际高度不同，换窗会改变整篇高度，使滑块偏离鼠标。复用停止计时器，短暂停顿后直接刷新落点，不再排入下一帧，保持正文可读，不轮询、不写测高缓存或补偿锚点。继续拖动时重新计时，计时结束前松手或失焦则取消待执行的预览，按原有延迟做精确纠偏。

## NodeView 生命周期

安装完整快照时，`editorService` 在替换 EditorState 前按块数更新当前 editor 的虚拟化运行态。普通文档由 Vue `BlockView` 挂载块控件；虚拟化文档的入屏块使用 `RootBlockDomNodeView`，拖拽、批注、修订和历史由中央 `BlockChromeHost` 挂载。两者都有已挂载的正文（hydrated），但每个块只能有一个控件宿主。

[`RootBlock`](../../core/schema/RootBlock.js) 在创建和更新时用同一规则选择 Vue、原生 DOM、离屏占位或压测 Shell。切换文档或滚动换窗导致视图种类变化时，旧视图的 `update` 返回 false，由 ProseMirror 重建。双向切换与首块历史见[隐藏窗口验收](../../../../../../scripts/e2e/editor/block-history.acceptance.mjs)。

`PlaceholderShellView`、`RootBlockDomNodeView` 和非虚拟化压测用的 `RootBlockShellView` 创建/销毁时会发布 NodeView 生命周期事件。依赖真实 DOM 的底层逻辑应该订阅 `nodeViewLifecycle` 或消费 engine snapshot，不要用 `MutationObserver + querySelectorAll` 逆向猜测 DOM。

阶段 2 已经引入 `RootBlockRuntimeRegistry`。虚拟化大文档的 `RootBlockDomNodeView` 和普通小文档的 Vue `BlockView` 都注册 hydrated handle，handle 提供 `getDom / getContentDom / getChromeAnchor / getPos / getRect / measure`，但不包含任何 Vue 响应式状态。业务模块迁移时只依赖 runtime handle，不再关心当前块壳是 Vue 还是原生 DOM。

runtime registry、nodeViewLifecycle 和 BlockHeightCache 都必须按 editor owner 取实例：NodeView 注册、BlockChromeHost 读取、scrollHandshake 等待、窗口规划、高度回写、Engine cleanup 都要使用同一个 editor owner。这样 cleanup 当前 editor 只清理自己的 runtime handle / lifecycle entry / height cache，不会污染同屏另一个 editor。没有 editor owner 的调用只允许用于 legacy 单点测试或仍未迁移的兼容路径，新增主路径不能再使用无 owner 的全局运行期表。

历史单元测试如果确实需要访问无 owner legacy 表，必须从 `testing/legacyOwnerFallbackTestAdapter.ts` 导入 `getLegacy...ForTest` / `resetLegacy...ForTest` 这类显式入口。不要在新测试里直接调用无 owner `getRootBlockRuntimeRegistry()`、`resetRootBlockNodeViewLifecycleRegistry()` 或 `resetRenderVirtualizationBlockHeightCache()`；这会把测试约定伪装成生产 API 契约。

`scrollHandshake.ts` 等待的是 runtime handle：

```ts
blockId / pos -> hydrate + pin -> await hydrated runtime handle -> selection / scroll
```

默认等待时间在 `renderVirtualizationConstants.ts` 中集中配置。不要把这条链路退回逐帧轮询 DOM。`nodeViewLifecycle` 仍保留给 placeholder / shell 诊断和历史兼容；新增交互入口优先走 runtime registry，且必须传入当前 editor owner。

拖拽后恢复操作焦点时，只有 textblock 子节点才使用内容末尾的 `TextSelection`。图片、表格、分割线等没有 inline content 的块选择整个 `rootBlock`，不能把选区放在它们的节点边界上。

## KeepAlive

保活是租约语义，不是裸 `pinnedSet.add/delete`：

- Vue 组件优先用 `useRenderVirtualizationKeepAliveLease(...)` 或注入的 `RENDER_VIRTUALIZATION_KEEP_ALIVE_PORT_KEY`。
- 非 Vue / NodeView / position 入口统一走 `applyRenderVirtualizationKeepAliveCommand(...)`、`dispatchNodeViewRenderVirtualizationKeepAlive(...)` 或 `dispatchPositionRenderVirtualizationKeepAlive(...)`，并在能拿到 port 时必须传入 port。
- `keepAliveEvents.ts` 是 internal legacy adapter，只允许 RenderVirtualization 内部、测试和仍未迁完的兼容层使用。新增业务代码禁止直接派发 raw DOM event。
- Engine 内部用 `KeepAliveRegistry` 合并租约，再同步提交 pin/unpin。

同一个 block 可以同时被 selection、toolbar、IME、table-ai 等多个 reason 保活。释放一个 reason 不能误释放其他来源。

## Revision 协议

大文档 pending 采用两层状态：

- canonical pending：全量数据索引，可以加载 10000 条。
- active revisionMark：只在当前 hydrated window 内按需投影。

虚拟化主路线中，pending header / indicator 不再由每个入屏 rootBlock 内的 Vue `BlockChrome` 承担；离屏 placeholder 不显示块级 chrome，也不投影 `revisionMark`。阶段 3 会通过中央化 `BlockChromeHost` 把 active 块的 chrome 挂到 `RootBlockDomNodeView` 暴露的 anchor 上。`RootBlockShellView` 的文档流 header slot 只服务非虚拟化 Shell 压测路径。`RevisionOverlayLayer` 只保留 hover / selection 的浮动 Accept/Reject 工具栏，不能再承担常驻 header。

这保证顺序是：

```text
正文 hydrate -> BlockChrome / header 稳定显示 -> diff 按需投影
```

Shell pending diff 投影属于低优先级渲染补齐：bridge 消费 engine 发布的真实 hydrated window 后，优先让正文和 header 完成绘制，再通过 `ui/scheduling/editorIdleScheduler.ts` 做空闲调度；没有 idle API 时才回退到下一帧。单次 idle 只处理一个小块预算，不能把整个 220 块窗口一次塞进 Markdown resolve / RichDiff，也不能把这些重活放回 scroll 回调或 hydrate 提交的同一帧。

Shell pending 投影必须串行执行。该流程归属 Revision 编排层，入口在 `features/Revision/orchestration/shellPendingProjection/setupShellPendingProjectionBridge.ts`；RenderVirtualization 发布窗口快照并提供只读视口锚点，不直接读取 RevisionStore。预装范围大于实际可见区域，换窗后高度也可能改变。投影侧仅在需挑选中心批次时读取当前锚点，不修改滚动位置。新窗口首批优先于屏外补批，普通滚动仍让正文先绘制。`createShellPendingProjectionQueue.ts` 负责维护“当前批次执行中 / 执行期间又来了新窗口”的语义；bridge 主流程只决定候选块和下一次调度，不再手写并发锁。

`file-content-loaded` / `pending-revisions-loaded` 这类加载后事件只允许调用 `RenderVirtualizationEngine.scheduleRefresh(...)`。不能在事件同步栈里调用 `refreshNow(...)`，否则会在 direct-state 大文档注入刚返回时再次提交 ProseMirror plugin state，和 Vue / Tiptap 后续 flush 叠在同一轮事件循环里，1500+ rootBlock 场景会出现 DevTools 都无法继续输入的卡死。真正的 pending 投影必须等 engine 下一帧发布 snapshot 后再由 bridge 消费。

不要让 Revision 直接读取 RenderVirtualization 内部 state；两边通过 blockId、engine snapshot 和公开投影入口协作。

## 图表块

图表 NodeView 以 `useCurrentBlockActivation().isUiActive` 决定是否持有 ECharts 实例：离屏释放实例、监听与未完成的过渡，保留占位（绘图区固定高度）和会话级阅读状态；
再入屏直接显示最终结果。源码编辑面板打开期间通过保活端口保持所在 rootBlock 不被占位化。

内容块通过 NodeSpec 的 `estimateBlockHeight` 窄合同提供不读取 DOM 的初始高度。RootBlock 首次创建占位和窗口规划都消费该合同；图表贡献三档绘图区高度及标题、说明、图例的估计，不直接写虚拟化缓存。
估计按文档身份更新，与真实测量分开保存，不进入正文自适应均值；真实测量优先，规格导致估高变化时使旧测量失效。1600 块文档首滚前也能预留图表空间。宽度相关的文字换行仍是近似值，入屏后由实际测量修正。

## Editor 运行时安装

Editor 级虚拟化 wiring 统一收口在 `ui/runtime/setupEditorVirtualizationRuntime.ts`：

- 创建 `BlockVisibilityManager` 和 `RenderVirtualizationEngine`；
- 用 `ui/runtime/resolveEditorScrollRoot.ts` 按当前 Editor 自己的 DOM 往上找最近的 `.editor-shell` 作为滚动容器，engine、visibility manager 和 `EditorContext.vue` 的滚动监听、定位都从返回的 `getScrollRoot()` 取；
- 在 scroll root ready 后统一 `resetObserver()` 并触发 `scroll-root-ready` refresh；
- 组件卸载时按同一入口释放 bridge、engine 和 visibility manager。

滚动容器规则：

- 不用全局 `document.querySelector('.editor-shell')`。工作台外层 `.app-scene-shell` 曾与正文同名，engine 在挂载前绑定了外层，导致长文档滚动后只剩空白占位。分栏时全局查找仍可能取得别的编辑器。
- Editor 还没挂进文档时 `getScrollRoot()` 返回 null，不兜底；`viewportTracker.install()` 每次以 `getScrollRoot()` 当前值为准，容器变了就从旧容器摘下监听、挂到新容器。
- 回归测试：`integration/renderVirtualization.integration.test.ts` 模拟旧工作台的同名外层和正文晚挂载，验证滚动后视口补齐；`controller/viewportTracker.test.ts` 验证容器变化后监听跟着换。

`EditorContext.vue` 只负责提供 editor 生命周期，并把 runtime 返回的 `renderVirtualizationEngine`、`blockVisibilityManager` 继续通过 InjectionKey 暴露给子组件。不要在 `EditorContext.vue` 或其他 UI 组件里重新创建第二套 engine、visibility manager 或 pending projection bridge。

## 调试入口

默认不刷屏，只写 ring buffer：

```ts
window.__EDITOR_VIRTUALIZATION_DIAG__.print()
window.__RENDER_VIRT_ENGINE_PERF__.getLast()
window.__RENDER_VIRT_ENGINE_PERF__.getHistory()
window.__RENDER_VIRT_ENGINE_PERF__.getRecentSummary()
window.__RENDER_VIRT_ENGINE_PERF__.getAnomalies()
window.__RENDER_VIRT_VIEWPORT_PERF__.getHistory()
window.__SHELL_PENDING_PROJECTION_PERF__.getLast()
window.__SHELL_REVISION_HEADER_PERF__.getLast()
```

需要详细日志时再打开：

```ts
window.__EDITOR_FLAGS__.set('renderVirtualizationDebugLogging', true)
window.__EDITOR_FLAGS__.set('revisionDebugLogging', true)
```

常用大文档 pending 压测：

```ts
await window.__REVISION_TEST__.clear()
await window.__REVISION_TEST__.seed(10000)
await window.__REVISION_TEST__.diagnose()
await window.__REVISION_TEST__.diagnoseWindow()
```

## 测试

核心回归测试：

```bash
npx vitest run \
  apps/renderer/domains/editor/features/RenderVirtualization/integration/renderVirtualization.integration.test.ts \
  apps/renderer/domains/editor/features/RenderVirtualization/integration/pendingProjection.integration.test.ts \
  apps/renderer/domains/editor/features/RenderVirtualization/integration/perEditorRegistry.design-gate.test.ts \
  apps/renderer/domains/editor/features/RenderVirtualization/renderVirtualizationExports.static-guard.test.ts \
  apps/renderer/domains/editor/features/RenderVirtualization/renderVirtualizationImportBoundary.static-guard.test.ts \
  apps/renderer/domains/editor/ui/services/editorFeatureFlags.runtime-boundary.test.ts \
  apps/renderer/domains/editor/features/RenderVirtualization/functions/readRenderVirtualizationTransactionMeta.test.ts \
  apps/renderer/domains/editor/features/RenderVirtualization/controller/renderWindowPlanner.test.ts \
  apps/renderer/domains/editor/features/RenderVirtualization/controller/renderWindowMath.test.ts \
  apps/renderer/domains/editor/features/RenderVirtualization/controller/renderVirtualizationEngine.test.ts \
  apps/renderer/domains/editor/features/RenderVirtualization/legacyOwnerBoundary.static-guard.test.ts \
  apps/renderer/domains/editor/features/RenderVirtualization/state/renderVirtualizationPlugin.test.ts \
  apps/renderer/domains/editor/features/RenderVirtualization/state/blockHeightCacheRegistry.test.ts \
  apps/renderer/domains/editor/features/RenderVirtualization/state/keepAliveRegistry.test.ts \
  apps/renderer/domains/editor/features/RenderVirtualization/state/nodeViewLifecycle.test.ts \
  apps/renderer/domains/editor/features/RenderVirtualization/runtime/RootBlockRuntimeRegistry.test.ts \
  apps/renderer/domains/editor/features/RenderVirtualization/controller/scrollHandshake.test.ts \
  apps/renderer/domains/editor/features/RenderVirtualization/controller/keyboardPreHydration.test.ts
```

和 Revision / Shell 路径相关的测试：

```bash
npx vitest run \
  apps/renderer/domains/editor/features/RenderVirtualization/integration/pendingProjection.integration.test.ts \
  apps/renderer/domains/editor/features/Revision/orchestration/shellPendingProjection/setupShellPendingProjectionBridge.test.ts \
  apps/renderer/domains/editor/ui/blockChromeHost/sources/useRenderVirtualizationKeepAliveChromeSource.test.ts \
  apps/renderer/domains/editor/ui/composables/useBlockChromeMountState.test.ts \
  apps/renderer/domains/editor/features/Revision/store/__tests__/blockRevisionAction.test.ts
```

## 相关文档

- [虚拟化演进路线](../../docs/virtualization-evolution-roadmap.md)：大文档虚拟化演进路线、阶段状态和跨阶段不变量。
- [性能基线](../../docs/perf-baseline-2026-Q2.md)：性能基线、自动压测记录和回归结论。
- [Revision](../Revision/README.md)：pending / revision 与虚拟化的协作协议。
