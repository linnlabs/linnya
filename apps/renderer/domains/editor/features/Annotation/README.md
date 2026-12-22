 #  Linnya 批注系统架构文档

本文档详细阐述 Linnya 编辑器中批注（Annotation）的文档归属、布局与交互。

## 0. 文档归属与持久化

- 持久化事实只存在于 `rootBlock.attrs.annotations`，与正文共同进入同一个 `content_json` 文档版本。
- `useAnnotationStore` 从 `editor.state.doc` 派生 read model，并通过 ProseMirror transaction 完成新增、修改、解决、回复和删除。
- `creating` / `editing` 与面板 `position` 仅是 Renderer 临时态，不进入 Markdown profile。
- CommonMark 不保留空段落；带批注的空 `baseBlock` 会先序列化为不可见的 `linnya-annotation-anchor:v1 empty-block` HTML comment，再输出与其他块完全相同的 Annotation comment。导入时锚点恢复空 rootBlock，批注仍归属该块。
- Markdown 导出把每条批注写成相邻的 `<!-- linnya-annotation:v1 ... -->`；普通 `<!-- comment -->` 导入时由 admission 边界补齐身份。
- 所有持久化新建都调用 `createMarkdownAnnotation()`，统一生成 `confirmed` 初态；用户确认只是把本地 `creating` draft 提交为正式批注，不是 Revision pending。
- Review 工具和 `edit_file` / `write_file` 最终都进入 Markdown Annotation 的统一 mutation 用例。普通 comment 创建批注；保持稳定 ID 修改 canonical comment 会编辑批注；删除 canonical comment 会删除批注；同次正文变化仍单独进入 Revision。
- 后端写入的批注由[文档会话](../document-session/README.md)同步，本模块提供判断与追加函数。远端只多了批注时原地追加：事务标记为 `internal`，不触发自动保存，也不进入撤销历史，编辑中的批注草稿保留；所在段落已被删除时放弃该段批注。其他变更随正文快照一起安装。
- 禁止恢复 annotations 表、Annotation CRUD IPC 或另存一份 sidecar 数组，否则正文版本与批注会再次产生双真相。
- 复制粘贴：复制给外部应用的文字不带批注；Linnya 内部粘贴原样带上，编号由 `remapPastedAnnotations` 决定：本文档里剪走再粘贴是搬动，编号不变；原来那条还在，或来自别的文档，就是副本，批注和回复都换新编号。规则见 `features/external-markdown/README.md`。

- 文档打开后，编辑器把正文里的批注按[评论接口](../../../comments/definitions/documentCommentsController.ts)登记给顶栏、右侧列表和卡片（[`editorDocumentComments`](./orchestration/editorDocumentComments.ts)）。接口跟着文档走：重装正文时沿用，切换或关闭文档后所有操作都返回失败。每次按键只重读变了的段落。
- **评论不进撤销历史，写完立即保存。** 撤销拆合段、整段删除时，当时的整项批注属性会被写回来；[`annotationLedger`](./functions/annotationLedger.ts) 记着每条最新的样子，撤销、重做之后以它为准改回，后来写的评论不会丢，删掉的也不复活。

### 0.1 只批注几个字：原文与位置跟踪

批注带 `quote` 时说的是段落里的几个字，没有时说的是整段。`quote` 的格式与找回规则由 `packages/schemas` 的 `document-comment-quote.ts` 负责，一段里哪些字可以批注由 `@linnya/markdown-document-core/block-text` 负责，前后端共用，本模块不另写一套。

- **位置只在编辑器里跟踪**：[`AnnotationAnchorExtension`](./extensions/AnnotationAnchorExtension.ts) 记每条批注现在对应的范围。打开和整篇重装时按 `quote` 找回，之后随每次编辑映射；打字不产生事务，也不写文档。紧挨着两头打的字不算，里面打的算。
- **找不到就退回整段**：范围里的字被删光或整个换掉时，在这一段现在的文字里再找一次，仍找不到就是“原文已改动”。每次缩短、删掉之前的样子都留着，撤销时接回原来的长度。
- **保存前写回**：文档会话在保存开始时调用 `writeBackAnnotationQuotes`，只写变了的。这个事务标为 `internal`、不进撤销，所以不会把文档重新标成未保存。原文找不到、或只找回开头一截的不写，存着的那份是以后找回来的唯一依据。
- **与远端合并**：`quote` 是推算出来的，合并时不参与冲突判断（`rebaseKeepingQuotes`）。否则本地只是打了字，远端有人回复，就会被当成两边改了同一条批注。
- **拆段、合段**：批注跟着那几个字走。拆段后搬到字所在的新段落；合段时后一段的批注（含整段的）搬到合并后的段落。搬动与拆合是同一步撤销。连字一起删掉的段落，批注随之删除。
- **待审修订**：没接受的新增不是正文，标为删除的字还在正文里。接受、拒绝时提交的正文直接带上决定后的 `quote`，两者始终是同一个版本；被整段替换的原文，接受后指到替换它的新文字。

已知限制：大文档里还没展开显示的待审块，编辑器没有它接受后的文字，只能在重装后按旧原文找回；原文本身被改掉的会退回整段。

## 1. 架构演进：从网格布局到独立浮动层

在开发过程中，我们探索了多种布局方案，最终选择了一种兼具灵活性和可维护性的模型。

### 1.1. 方案探索：全宽行与三栏网格布局 (已废弃)

我们最初曾尝试过一种“全宽行”的混合模型，该模型基于 CSS Grid 实现三栏布局：

```
[空白左翼] [主内容区] [批注区]
```

**优点**：
*   理论上，CSS Grid 可以完美处理内容与批注的对齐，避免滚动不同步的问题。
*   布局结构清晰，似乎更符合现代CSS的实践。

**遇到的问题**：
*   **实现复杂性高**：需要深度重构 `BlockView` 和 `rootBlock` 的渲染方式，将批注节点直接整合进 ProseMirror 的文档流 `NodeView` 中。
*   **布局 Bug**：在窗口缩放、内容动态变化时，频繁出现对齐错误和间距计算不准确的问题。
*   **点击失效**：遇到了难以调试的点击事件穿透和失效问题。
*   **维护困难**：CSS `calc()` 和 `clamp()` 的复杂组合使得样式难以预测和维护。

经过多次尝试，我们认为这种方案虽然理想，但实现成本和稳定性风险过高，因此决定放弃。

### 1.2. 当前方案：独立浮动层与同步滚动容器

我们最终回归并优化了“方案A”，并引入了一个关键的布局改进：**同步滚动容器**。

**核心思想**：
*   在可滚动的 `.editor-shell` 容器内部，我们引入了一个新的包装层 `.scroll-content-wrapper`。
*   这个包装器被设置为 `position: relative`，它的高度会由内部的编辑器内容（`.main-flow`）完全撑开，从而和整个可滚动文档等高。
*   关键在于，**内容区 (`.main-flow`) 和批注层 (`.annotation-layer`) 现在都是这个包装器的直接子元素**。
*   `.annotation-layer` 通过 `position: absolute` 和 `height: 100%`，变成了一个与文档内容**完全等高、且随之一同滚动**的透明浮层。
*   WorkspaceStage 外层和 Markdown Document Surface 内层都可能出现同名 shell/wrapper；
    批注运行时必须从当前 `editor.view.dom` 解析最近的 shell、wrapper 和其中的直接子
    `annotation-layer`，禁止使用全局 `document.querySelector` 取“第一个同名元素”。

**优点**：
*   **坐标系统一**：内容和批注层处于同一个可滚动的坐标系中，从根本上解决了所有“滚动不同步”的问题。
*   **长文定位**：优先按当前 Editor 和根块 ID 查询已挂载外壳，包括离屏占位。普通文档和历史内容 ID 沿用本编辑器内的 DOM 查询。
*   **Owner 隔离**：面板 Teleport 目标、块查询、滚动视口和位置计算都归属同一个 Editor 实例，右侧 pane、多层 shell 或未来同屏多 Editor 不会互相借用 DOM。
*   **解耦**：依然保持了批注渲染与 ProseMirror 文档流的完全解耦。
*   **定位简化**：使得位置计算变得极其简单和健壮，不再需要复杂的 JavaScript 模拟滚动。

### 1.3. 两种摆法：批注列与段落卡片

批注在文档窗格里有两种摆法，展示的是同一份 store 里的批注，操作也是同一套（[`useAnnotationPanelActions`](./ui/useAnnotationPanelActions.js)）：

*   **批注列（column）**：窗格放得下时，批注排成正文右侧的一列，即 1.2 的浮动层方案，行为与原来一致。
*   **段落卡片（popover）**：窗格放不下时整列收起，不再把窗格撑出横向滚动。有批注的段落右侧常驻图标（两条以上显示条数，全部解决后变成对勾并变淡），点开是一张右沿对齐图标的卡片，列出这一段的全部批注；没有批注的段落仍是悬停才出现“添加批注”。

**切换依据**（[`resolveAnnotationLayoutMode`](./functions/resolveAnnotationLayout.ts)）：

*   按当前 Editor 所在**文档窗格**的宽度判断，不按视口；右栏、侧栏收放和拖动分隔线都会触发重判。窗格由布局管理器的 `getLayoutViewportElement()` 给出，不用全局查询。
*   列需要的宽度 = 正文右边界 + 图标偏移 + 间距 + 列宽 + 右侧留白。列宽也按窗格宽度分档（原来按视口媒体查询，开着右栏时会落错档）。
*   从卡片切回列要多出一段余量，拖动分隔线停在切换点附近时不会来回闪。

**卡片的开关与草稿**（[`useAnnotationPresentation`](./ui/useAnnotationPresentation.ts)、[`AnnotationPopover`](./ui/AnnotationPopover.vue)）：

*   卡片基于 renderer-ui 的锚定浮层定位、下拉面板与浮层栈：靠近窗口底部时翻到图标上方；Esc 只关最上一层（编辑框里的 Esc 只取消编辑）；滚动时卡片跟着图标走，图标滚出窗格时卡片关闭。
*   点到卡片外面、再点一次图标、Esc 关卡片、图标滚出窗格时，按列模式“点外面”的规则收尾正在写的内容：编辑中的保存当前草稿，新建中有内容就确认，空的就取消。
*   因窗格变宽切回列而收起卡片时**不收尾**：编辑草稿存在 store 的临时字段 `draftContent`，新建草稿本来就在 store，切回列后原样出现；再切回卡片时直接打开正在写的那一段。
*   这一段最后一条批注被删掉、切换文档时，卡片自动关闭。

**入口在两种摆法下的行为**（统一走 [`requestAnnotation`](./commands/AnnoRequestCommands.ts)，同一处可以有很多条，总是新写一条；正在写的那条先收尾）：

| 入口 | 批注的是 | 做什么 |
| --- | --- | --- |
| 选中工具条“批注” | 选中的字 | 新建草稿；卡片模式下草稿在卡片里写 |
| 快捷键 | 选中的字，没有选中时是整段 | 同上 |
| 段落菜单“添加批注” | 整段 | 同上 |
| 段落图标 | 整段 | 列模式新建草稿；卡片模式下段落没有批注时新建，已有批注时开关这一段的卡片 |
| 卡片里的“再写一条” | 整段 | 新建草稿 |
| 点正文标记 | — | 卡片模式打开这一段的卡片，并突出说的是这几个字的那几条 |
| 定位批注（从对话、审阅结果跳转） | — | 滚到该段后，卡片模式打开这一段的卡片 |

**选中的是哪几个字**（[`resolveAnnotationTarget`](./functions/resolveAnnotationTarget.ts)）：两头的空白收掉；选区停在上一段末尾或下一段开头时不算选中那一段；跨段时挂在第一段。图片、图表、公式、代码块和多个单元格批注整块。草稿建好后选区收起，由标记表示选中的字，否则写完点回正文会重新选上，再打字就盖掉了。

**正文标记**（[`annotationMarkPlugin`](./extensions/annotationMarkPlugin.ts)）：行内装饰，不改文档。每条批注各一层半透明底色，重叠处自然叠深；整段的、已解决的、原文找不到的不画。查找命中、修订和用户自己的高亮色与标记落在同一段字上时，由它们的底色说了算。标记与卡片互相加深读同一份 [`useAnnotationEmphasis`](./ui/useAnnotationEmphasis.ts)；它给编辑器派发事务前要等一轮，不能在 `watch` 里直接派发，原因写在代码里。

大文档（虚拟化）由中央 `BlockChromeHost` 挂图标：卡片模式下，已水合且有批注的块额外挂常驻图标，与悬停时的图标共用同一个 key，不会挂两份。开发期修订浮层不在这套规则内。

## 2. 核心定位系统

批注面板的精确定位是本系统的核心。它由多个模块协同工作，确保面板能始终与对应的文本块在垂直方向上对齐，并优雅地处理重叠。

### 2.1. 系统组件

*   `AnnoLayoutManager.js`: 布局系统的总协调器，提供统一的API接口。
*   `PanelPositionCalculator.js`: 负责计算单个批注面板的“理想”初始位置。
*   `PanelOverlapDetector.js`: **核心模块**，负责解决多个面板间的垂直重叠问题，并包含最终的位置计算逻辑和性能优化。
*   `PanelFinder.js`: 一个 DOM 工具类，用于高效地查找所需的元素（如 `.editor-shell`, 文本块等）。

### 2.2. 精确位置计算 (`calculateAnnotationPanelIdealPosition`)

面板样式最终写在 `annotation-layer` 的绝对定位子元素上，因此横纵坐标必须都以**实际挂载该面板的同一个 layer** 为原点。不能用 `offsetTop` 猜测 offset parent，也不能拿外层 Workspace wrapper 的 rect 去计算内层 Document Surface 中的面板。

**最终采用的公式**：

```javascript
const layerRect = annotationLayer.getBoundingClientRect();
const blockRect = rootBlockBody.getBoundingClientRect();
const idealTop = blockRect.top - layerRect.top;
const idealLeft = blockRect.right - layerRect.left + handleRightOffset + panelGap;
```

**公式解析**：
1. `PanelFinder(editor)` 先从当前 `editor.view.dom` 解析 owner-scoped `annotation-layer`。
2. `rootBlockBody` 是 `.root-block`。普通 Vue NodeView、虚拟化 hydrated NodeView 和带持久化批注的离屏段落都提供该定位元素。无批注的离屏块省略内层元素，创建与编辑中的块经保活协议保持装入。
3. 两个 `DOMRect` 相减会把 viewport 坐标转换为 layer 本地坐标；滚动时两者同向移动，差值不受滚动位置影响。
4. 横坐标从稳定的 rootBlock 右边界推导到批注按钮右侧，避免 Host surface 短暂换挂载点时把瞬时按钮 rect 写入 store。

**为什么这个方法更优越**：
*   **挂载与计算同源**：LayoutManager 同时向 Host 暴露真实 Teleport 元素，渲染和计算不会各自查询不同 layer。
*   **尺寸变化归属同源**：右侧窗格拖拽和宽度过渡不会触发 `window.resize`；监听 LayoutManager 暴露的当前 Editor owner 视口，并按动画帧合并重算。
*   **不依赖偶然的 offset parent**：在 `.editor-main-content`、NodeView 或 Surface 布局变化后仍成立。
*   **支持嵌套 pane**：右侧文档 pane 相对 Workspace 的横向偏移只会出现一次，不会重复叠加。
*   **错误不入库**：创建时如果 owner-scoped layer 尚未 ready，本次 draft 不创建；禁止用 `(0, 0)` 或全局 DOM 作为 fallback。

创建态和编辑态只保留纵向重叠避让结果，`left` 必须在每次布局时重新锚定。这样侧栏动画、pane resize 或历史错误位置都能自动归位，不会因为“正在输入”而永久锁死错误横坐标。

### 2.3. 重叠避让算法 (`handlePanelOverlaps`)

列模式按文档位置排序，同块内按现有纵坐标保序。每个面板只受前面面板的最终底边和最小间距影响。每次按顺序取理想位置和最小安全位置中更靠下的一处，再用本面板的底边加间距推进下界。先完成测量，最后只提交有变化的坐标。排序后避让只需一轮，离屏面板同样参与。

## 3. 性能优化策略

### 3.1. 滚动时按摆法调度

`EditorContext.vue` 只在列模式下按帧合并滚动引起的布局请求。卡片模式没有批注列，`AnnotationPopover` 通过图标锚点跟随滚动，图标离开窗格时关闭。文档加载、编辑和尺寸变化也可能请求全量避让。布局器只在当前 Editor 对应的浮层里挂有面板时执行。创建和移动命令仍能独立查询段落坐标。切回列模式后，`BlockChromeHostAnnotationPanel.vue` 会等面板挂进当前编辑器的浮层，再请求一次完整布局。

### 3.2. 可见性过滤的边界

`IntersectionObserver` 在第一个所属块挂载后通过 `resolveEditorScrollRoot` 取当前 Editor 的滚动容器为根，维护 `visibleBlockIds`。列模式的滚动刷新只在初步位置计算时按该集合过滤，随后仍需按文档顺序对所有面板执行重叠避让。拖拽等需要重置理想位置的场景也要全量更新。批注密集时，全局避让的成本随批注总数增长。

### 3.3. 与编辑器虚拟化的关系：当前不建议继续下钻改造

在编辑器虚拟化 Phase 3 研究中，我们专门评估过“批注系统是否要按激活块消费（只处理可见/激活块）”。结论是：**当前阶段不建议贸然修改批注系统**。

原因不是批注系统没有优化空间，而是它的核心布局能力本质上是一个**全局解算问题**，不能简单类比 CodeBlock / ImageBlock 这类“块内重 UI 按激活显隐”的优化方式。

#### 为什么风险高

1. **重叠避让是全局算法**
   - `PanelOverlapDetector.handlePanelOverlaps()` 会先按文档位置排序，再依次计算所有面板的最终 `top`
   - 一个面板的位置取决于它前面所有相关面板的最终底边
   - 这意味着离屏面板虽然不在视口里，仍然可能影响屏内面板的最终布局结果

2. **当前系统仍然依赖“全量参与者”**
   - `AnnotationPanel.vue` 仍然会全量同步 `store.annotations` 并全量渲染面板
   - `PanelOverlapDetector` 虽然引入了 `IntersectionObserver`，但目前主要用于滚动态的局部更新过滤，最终仍会无条件进入 `handlePanelOverlaps()` 做全局重叠解算

3. **现有效果来之不易，回归风险极高**
   - 这套批注布局、同步滚动、重叠避让、编辑态稳定性，都是长期打磨的结果
   - 如果简单地把“离屏批注”从参与集合里移除，极易出现面板跳位、重叠关系突变、滚回时重新洗牌等体验回退

#### 当前判断

- **批注密集文档**：已移除卡片模式的整列避让与列模式的重复前序扫描
- **工程侧现状**：批注系统当前的复杂度、风险和已有视觉效果，使其不适合作为现阶段的优先优化对象
- **当前决策**：**先不推进“批注系统按激活块消费”改造**

补充：在 rootBlock 渲染虚拟化推进后，批注模块只接入两件低风险能力：

1. **交互保活声明**：`useAnnotationVirtualizationKeepAlive.ts` 会把创建中、编辑中、鼠标悬停中的面板按 `blockId` 汇总成集合，并通过 RenderVirtualization 的 `keepAliveEvents` 协议向 `editor.view.dom` 派发 `reason='annotation'`。这样 placeholder 虚拟化不会在用户正在操作批注时把目标块切走。
2. **Host 挂载层 read-model**：`readModel.ts` 暴露 `useAnnotationHandleSummary(blockId)` 和 `useAnnotationPanelPresence()`，分别服务 Host 的批注入口和全局批注面板挂载。Host 只决定“按钮 / 面板挂在哪里、是否需要挂载”，不接管批注布局算法、store 数据结构、重叠避让或持久化流程。

这不是说该方向永远不做，而是说在**没有明确性能瓶颈证据**之前，不应该为了理论上的一致性而破坏一个已经很稳定、很精妙的系统。

#### 未来什么时候再考虑

只有在满足以下任一条件时，才建议重启这项改造：

1. 出现真实的大文档场景，且单文档批注数量明显增长
2. 通过埋点或性能录制，确认瓶颈确实落在批注布局链路，而不是别的子系统
3. 有足够测试预算覆盖以下回归面：
   - 滚动时面板稳定性
   - 编辑态 / 创建态面板高度变化
   - 批注定位与滚动到目标块
   - 块拖拽、块删除、文档结构变化后的重排

#### 如果未来要做，建议先做什么

建议先做**观测与方案设计**，而不是直接改算法：

1. 增加埋点：批注总数、当前可见批注数、滚动期间重排次数、`handlePanelOverlaps()` 平均耗时
2. 明确“离屏批注”的语义：
   - 是否完全不参与避让
   - 是否保留最后一次位置
   - 是否只在激活窗口内做局部避让
   - 是否需要“隐藏但保留布局影响”的中间态
3. 先形成专项设计文档，再考虑落地实现

简而言之：**批注系统不是不能动，而是必须在有证据、有方案、有回归保障的前提下动。当前阶段，维持现状是更理性的选择。**

## 4. 模块职责与耦合分析

我们的定位系统被精心设计为一组**高内聚、低耦合**的模块。每个文件都有明确且单一的职责，通过清晰的API相互协作，共同完成复杂的布局任务。

### 4.1. 职责划分

#### `PanelFinder.js`
*   **职责**: **DOM查询器**。
*   **内聚性**: 极高。它的唯一任务就是根据选择器或ID查找特定的DOM元素（如`.editor-shell`、`.annotation-layer`、特定的块或面板），并提供获取元素尺寸（`Rect`）的统一方法。它不包含任何定位逻辑。
*   **耦合性**: 极低。它被其他模块依赖，但它自身不依赖任何其他模块。它是一个纯粹的、可复用的DOM工具。

#### `PanelPositionCalculator.js`
*   **职责**: **初始位置计算器**。
*   **内聚性**: 高。它的核心职责是计算单个批注面板**首次出现或需要重置时**的“理想”位置。它封装了计算初始`top`和`left`值的逻辑。
*   **耦合性**: 低。它依赖 `PanelFinder` 来获取DOM信息，并依赖 `PanelOverlapDetector` 来处理后续的重叠问题。它扮演着一个中间协调者的角色，但其自身的定位算法是独立的。

#### `PanelOverlapDetector.js`
*   **职责**: **布局解算与性能核心**。
*   **内聚性**: 高。这是系统中最复杂的模块，但其所有功能都围绕一个核心任务：**解决面板间的垂直重叠**。它内部包含了排序算法、顺序避让逻辑、最终位置的精确计算公式，以及所有性能优化措施（`IntersectionObserver`）。
*   **耦合性**: 低。它依赖 `PanelFinder` 来获取DOM信息，并依赖 `AnnotationStore` 来读写面板的最终位置。它不知道 `PanelPositionCalculator` 的存在，只专注于解决布局冲突。

#### `AnnoLayoutManager.js`
*   **职责**: **公共API外观 (Facade)**。
*   **内聚性**: 中等。它本身不实现任何复杂的逻辑，而是将底层模块（`Calculator`, `Detector`）的功能组合起来，为上层应用（如 `EditorContext.vue`）提供一个干净、统一的接口（如 `recalculateAllPositions`, `observeBlock` 等）。
*   **耦合性**: 低。这是**依赖倒置原则**的体现。上层应用只与 `AnnoLayoutManager` 这个稳定的接口交互，而不需要关心底层定位和重叠算法的复杂实现。这使得底层的实现可以被随意替换和优化，而不会影响到上层调用。

#### `AnnoLayoutPlugin.js`
*   **职责**: **ProseMirror文档变更监听器**。
*   **内聚性**: 极高。它是一个Tiptap/ProseMirror插件，唯一的作用就是监听文档的结构性变化（`docChanged`）。当变化发生时，它通过 `layoutManager` 的API触发一次全局的位置重算。
*   **耦合性**: 极低。它只知道 `layoutManager` 的 `recalculateAllPositions` 这一个方法。它不关心位置是如何计算的，也不关心重叠是如何解决的，只负责在正确的时机（文档变更后）发出“需要重新布局”的信号。

#### `BlockLifecycleExtension.js`
*   **职责**: **块生命周期监视器（数据完整性）**。
*   **内聚性**: 极高。专门用于监控 `rootBlock` 的删除操作。它在 ProseMirror 事务层面比较前后的文档快照，识别出被删除的块 ID。
*   **耦合性**: 极低。它不直接操作批注数据，而是通过发射通用的 `block-operation` (delete) 事件来通知系统。这确保了无论是通过键盘（Backspace/Delete）、剪切还是菜单命令删除块，都能触发统一的清理逻辑，保证批注数据不会残留。

### 4.2. 总结

这个系统是一个典型的**关注点分离 (Separation of Concerns)** 设计：

*   **DOM查询 (`Finder`)**、**初始定位 (`Calculator`)**、**冲突解决 (`Detector`)**、**外部接口 (`Manager`)**、**视觉更新 (`LayoutPlugin`)** 和 **数据清理 (`LifecycleExtension`)** 被清晰地分离开来。
*   数据流是单向且可预测的：
    *   布局更新：`LayoutPlugin` 触发 -> `Manager` 调用 -> `Detector` / `Calculator` 计算 -> 更新 `Store` -> 视图响应。
    *   数据清理：`LifecycleExtension` 检测删除 -> 触发 `block-operation` -> `BlockEventHandler` 响应 -> 调用 `AnnoDeleteCommands` -> 清理 `Store` 和 UI。
*   这种低耦合的设计使得系统非常健壮和可维护。例如，如果我们想改变重叠算法，只需要修改 `PanelOverlapDetector.js`；如果想改变触发时机，只需要修改 `AnnoLayoutPlugin.js`，而不会影响到其他部分。

结构树：

```
Annotation/
├── index.js
├── useAnnotationStore.js
├── BlockEventHandler.js
├── AnnoLayoutPlugin.js
├── AnnoHighlightState.js
├── commands/
│   ├── index.js
│   ├── AnnoStateCommands.js
│   ├── AnnoCreateCommands.js
│   ├── AnnoMoveCommands.js
│   ├── AnnoDeleteCommands.js
│   └── AnnoRequestCommands.ts      # 各入口“给这段写批注”的统一规则
├── config/
│   └── contextConfig.ts
├── extensions/
│   └── AnnoKeyboardExtension.js
├── keyboard/
│   └── AnnotationKeys.js
├── position/
│   ├── index.js
│   ├── PanelPositionCalculator.js
│   ├── PanelOverlapDetector.js
│   ├── PanelFinder.js
│   └── AnnoLayoutManager.js
├── definitions/
│   ├── annotationLayout.ts         # 摆法、尺寸常量、图标状态
│   ├── annotationEditorEvents.ts   # 快捷键、段落菜单经 Editor 事件请求新建批注
│   └── annotationShortcut.ts       # 新建批注的按键与菜单标注
├── functions/
│   └── resolveAnnotationLayout.ts  # 摆法判断、列宽分档、图标状态
├── ui/
│   ├── AnnotationDisplay.vue
│   ├── AnnotationEditor.vue
│   ├── AnnotationItem.vue          # 单条批注：新建 / 编辑 / 展示三态，列和卡片共用
│   ├── AnnotationPanel.vue         # 批注列
│   ├── AnnotationPopover.vue       # 段落卡片
│   ├── NewAnnotation.vue
│   ├── AnnotationHandle.vue        # 段落右侧图标按钮
│   ├── useAnnotationPanelActions.js
│   └── useAnnotationPresentation.ts
└── utils/
    └── autoResize.js
```

## 5. 预留能力：批注回复（Reply API）

我们准备为批注增加“回复”能力，但当前阶段**只提供 API 入口**，不在正式 UI 中开放真实回复按钮（未来用于 AI 回复/协作回复）。

### 5.1. 数据规则

- **数据结构**：在 `Annotation` 对象中增加可选字段 `replies`（数组），每条回复包含 `id/content/author/createdAt`。
- **持久化**：回复随所属 Annotation 写入 `rootBlock.attrs.annotations[].replies`，复用文档 transaction 与自动保存链路。
- **命令层**：提供 `AnnoReplyCommands.ts` 的最小封装（例如 `appendAnnotationReply`），避免让 UI 直接操作 store 细节。

### 5.2. 开发期临时按钮（仅 DEV）

为了调试方便，我们在 `AnnotationDisplay.vue` 中增加了一个仅在 `import.meta.env.DEV` 下可见的临时按钮，用于触发“追加回复”的 API。

注意：该按钮仅用于开发调试，正式版本不提供回复入口。
