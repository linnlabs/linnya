# Renderer UI

`@linnya/renderer-ui` 是 Linnya Host 与 renderer 插件共享的 browser-safe UI 包。它拥有基础组件、通用图标、组件本地化合同、主题与 token、scroll capability、字体栈展示纯规则，以及这些能力的唯一源码身份。

原 `apps/renderer/shared/components`、`shared/styles` 与 UI/scroll Host facade 已退出。基础能力由本包唯一
拥有；单一业务 UI 已归还 app/domain/feature。每个能力只有一个源码和 CSS owner，禁止兼容转发、双份样式、
deep import，或重新建立 Host 级通用组件杂物目录。完整消费示例见 [使用指南](./docs/usage-guide.md)。

## 文档导航

- [设计规范](./docs/design.md)：Linnya 的视觉语言——表面与文字层级、功能色、角色字阶、间距、圆角、投影、动效、交互状态与图标怎样取值，以及刻度棘轮门禁。新增界面或修改视觉前先读。
- [使用指南](./docs/usage-guide.md)：各公开组件的消费示例、状态所有权与扩展面。
- [版本与装配检查表](./docs/release-checklist.md)：判断版本级别、插件兼容 range 与发布验证。
- [组件画廊](../../scripts/development/features/ui-gallery/README.md)：`pnpm -s ui-gallery` 本地查看全部公开组件、token 实测值与三套主题，改视觉前后对比用。

本 README 记录包的边界、公开入口和组件合同；CSS 归属、选择器命名和样式装载等 Host 工程规则见
[Renderer 样式指南](../../apps/renderer/app/styles/guide/style-guide.md)。

## 公开入口

- 包根：BaseButton、IconButton、`resolveIconButtonElement`、LinkButton、Skeleton、SkeletonBlock、SkeletonRows、StatusBadge、CommandBar、FloatingToolbar、ToolbarGroup、ToolbarButton、ToolbarColorButton、ToolbarColorSymbol、ToolbarMenuButton、`containsWithControlledPopups`、DropdownPanel、DropdownTransition、PopoverList、PopoverRow、PopoverText、PopoverSeparator、PopoverFooter（及 `POPOVER_INSET_CLASSES`，见“浮层里的内容”）、ActionButtons、CharacterCount、CustomCheckbox、CustomRadio、Switch、TagChip、SegmentedTabs、OptionGroup、PageSectionHeader、ScrollToBottomButton、MiddleTruncateText（及 `renderMiddleTruncateText`、`isMiddleTruncateTextTruncated`、纯函数 `splitMiddleTruncateText`；单行名称截中间，见[使用指南](./docs/usage-guide.md)“名称的中间截断”）、CustomTextInput、InlineTextInput、SecretInput、CustomTextarea、CustomNumberInput、CustomSlider、CustomSelect、BaseDropdown、TextPopover、Modal、AlertDialog、ImagePreviewModal、CodePreview（及 `canRunCodePreview`，见“代码运行预览”）、DataGrid（及纯函数 `parseTabularText`）、FilterMenu、FilterConditionChip、看板与详情栏样式原语（`BOARD_CLASSES` 等、`DETAIL_PANE_CLASSES`，见“看板与详情栏”）、NavList、NavListItem、`useModalPresence`、MonthCalendar、SimpleDatePicker、TimePicker、RecurrenceFields（及纯函数 `localDateTimeToDate`、`toLocalTime`、`toggleRecurrenceWeekday`）、ColorSwatchGrid、ColorPickerPanel、ColorEditor、DraggablePanel、HoverTooltip、NotificationBar、`useCopyFeedback`、`useActionFeedback`、`applyTextareaAutoResize`、锚定浮层定位（`useAnchoredPosition` 等，见“锚定浮层定位”）、颜色/面板/Tooltip 定位纯函数、Tooltip 窗口焦点 port、`useHoverTooltipService`、浮层栈（`useModalOverlay`、`useEscapeLayer`，弃用的 `useModalFocus`，见“浮层栈”）、`useImagePreviewSource`、界面调度函数（见“界面时序”）、Renderer UI overlay layer 常量/纯函数，以及对应公开 props/value/variant/option/section/geometry/notification/classNames 类型。`CustomSelect` 可通过 `optionLabelOverflow` 为受宽度约束的选项启用省略（末尾或中间，`middle-ellipsis` 用于文件名、文档名）或 hover 滚动，通过 `showOptionLabelTooltip` 控制被截断的长选项是否使用浏览器原生 tooltip（只在悬停时标签确实被截断才出现，文字完整可见的选项没有提示；信息面板的值也不拿值本身当提示），通过 `optionsMotionDirection` 指定面板在触发器下方还是上方（Portal 面板以它为首选、放不下翻到另一侧），`optionsGap` 指定面板离触发器的距离（默认 4px，工具条与底栏上的按钮式菜单传 8），`optionsAlign` 指定面板左沿（`start`，默认）还是右沿（`end`）对齐触发器，入场按它从对应的角长出来；`showSelectedCheckmark` 在可直接选中的选项右侧为选中项显示对勾（预留定宽槽位，默认关闭）；选项的 `toggle`（自 3.41.0）表示开关项，动作菜单里按 `menuitemcheckbox` 暴露，开着时只打勾、不铺选中底色；选项的 `keepOpen`（自 3.51.0）让选中后菜单保持打开，用于连续勾选；`searchable` 在菜单顶部加搜索框按选项文字与 `keywords` 筛选（自 3.35.0，见使用指南“菜单与下拉”）。`CustomSelect` 默认把面板挂到 body（`usePortalToBody` 默认 `true`）：弹窗、设置页和滚动容器里的菜单不会被祖先 `overflow` 裁切，层级用 `portalMenu` 盖过弹窗，Escape 与外部点击仍按浮层栈先后处理；确实需要留在原位的菜单显式传 `usePortalToBody: false`。挂到 body 时面板默认与触发器同宽，以像素给出的 `minWidth` 可以撑宽（不超过视口），翻转与收边都按这个宽度计算。选项可用 `description` 在标签下方加一行说明；`variant` 除 `danger` 外还有 `warning`，用警示色加粗标签，表达需要留意但不是破坏性的选项。`selected-value` 插槽可把触发器内容换成图标等；`triggerTooltip` 让触发器改用共享提示服务的悬停提示（不再有原生 `title`），没有 `triggerAriaLabel` 时它也是可访问名称。新增导出必须属于跨业务稳定 UI 能力，并同步 runtime entry catalog。
- 包根还导出[文本搜索](#文本搜索)纯函数 `matchSearchText`、`matchesSearchQuery`、按需加载拼音读音表的 `loadSearchPinyin` 与类型 `SearchMatchOptions`、`SearchTextMatch`、`SearchMatchRange`。
- `/font-stack`：Office/CJK/Latin 候选字体栈、CSS `font-family` 格式化与公开结果类型；这是无 Vue、DOM、CSS、Host 状态的纯叶子入口。
- `/icons`：无业务语义的平台图标。内容锁定使用 `LockIcon`，命令权限的盾牌仍用 `ShieldKeyholeIcon`。3.31.0 新增 `ArrowSortIcon`（排序）、`ChevronCircleIcon`（下拉选择）、`GridIcon`（网格）、`GroupListIcon`（分组列表）、`LineSpacingIcon`（行距）、`NumberSymbolIcon`（数字）、`PersonIcon`（人员）和 `StopCircleIcon`（停止）。
- `/localization`：组件 message、fallback、resolver 与注入合同。
- `/scroll`：scroll viewport runtime、类型和 preset。
- `/theme`：内置主题 ID、selector 与纯函数。
- `/version`：运行时兼容性版本事实。
- `/tokens.css`：只包含公开/内部 token 与内置主题映射。
- `/styles.css`：Host 唯一加载的完整 package 样式。

`CommandBar` 是停靠在画布或文档边上的命令条表面，由 Slides、Canvas 的顶部命令条、Canvas 右下角的缩放条与 Agent 审阅条和 Markdown 的悬浮格式条共用；位置与命令归调用方。`FloatingToolbar` 与 `ToolbarGroup` 由 Editor 选区／修订条和 Slides 对象属性共同消费。共享包拥有表面、分组、按钮、颜色标识与下拉动效；Editor 的选区保护与 Slides 的锚点、属性草稿和提交仍由各自 owner 负责。

`package.json` 显式列举全部入口。未列出的 `src/**`、组件文件和内部 CSS 都不是 API。

`LinnyaIcon` 品牌标识也从 `/icons` 提供；`variant="compact"`（默认）用于小尺寸，
`variant="display"` 用于 32px 及以上的展示尺寸。图形使用 `currentColor`，默认品牌色由包样式提供；
调用方可在图标根节点通过自己的 class 设置颜色。组件不绘制背景，首页空态由页面 owner 布局。由 Linnya 执行的
操作（AI 引用、AI 创建、AI 评论等）用 compact 稿作入口图标；放在品牌色实底按钮里时，调用方把颜色改为按钮文字色。

`LinnyaLoadingIcon` 是 Linnya 正在工作时的加载图标，按 `activity` 表达在做什么：`thinking`（默认，摇曳）等待回复、推理中，
以及转写、翻译、审阅、摘要等处理已有材料；`generating`（生长）生成新内容。`processing` 已弃用，显示为摇曳，下一个 major 删除。
默认 18×18，可传 `color` 改色。
少数图标带状态动效（方向箭头、复制、显示 / 隐藏、播放 / 暂停、发送 / 暂停 / 继续、刷新、加载），样式随 `/styles.css` 提供，
只引用 motion token，减少动态效果时停在静态图形。

## 新增通用组件设计规范

本节是 Renderer UI 新增、抽取和公开组件的权威准入规范。它解决三个问题：能力是否应该进入本包、进入后由谁
拥有哪些合同、怎样证明 Host 与插件可以长期安全依赖。名字看起来通用、DOM 相似或当前目录不好归类，都不能
单独构成抽包理由。

### 1. 归属准入

公开组件或 capability 必须同时满足以下条件：

1. 已有至少两个独立业务 owner 的真实消费者，或已经存在可证明的重复实现；只有一个消费者时，默认先留在该
   app/domain/feature 内。包内组件为了实现既有公开能力而使用的内部构件不受消费者数量限制，但不能因此自动导出。
2. 各消费者复用的是同一语义、交互和变化原因，而不只是外观相似。例如“模型选择”和“画布对象菜单”都像下拉框，
   只有共同的选择/菜单机制属于本包，模型准入和画布命令仍属于各自业务。
3. 能力不读取业务 store、schema、权限、持久化、网络、Electron preload 或插件私有合同；调用方可以通过窄
   props、events、slots、resolver 或 browser-safe port 提供所需事实。
4. 本包可以完整拥有稳定的展示与交互合同，业务 owner 继续拥有业务规则、校验、异步流程、错误解释和状态编排。
5. 上移后能够删除原实现、复制样式或临时 facade，保持一个源码和一个 CSS owner；禁止以兼容为名长期保留双真源。

不满足以上条件时，组件应留在最近的 feature 或 domain。多个 feature 只在同一 domain 内复用时，应先进入该
domain 的 `shared`，而不是直接上升为全局 Renderer UI。未来出现第二个真实 owner 后，再以实际用例提炼共同合同。

以下内容明确不进入本包：业务表单和流程、读取 Host 状态的容器、业务实体卡片、带业务语义的 toolbar、插件品牌
组件、业务 schema/DTO decoder、权限或网络适配器，以及只为单一页面整理目录而创建的“通用” wrapper。

### 2. 组件职责与交互设计

- 组件只负责展示、浏览器交互和显式状态连接。能从输入确定计算出的规则放入同 feature 的 `functions/`；多步骤
  DOM 生命周期或交互协调才进入 `orchestration/` 或窄 composable，Vue 文件保持薄。
- 状态所有权必须明确。受控值使用严格类型的 props/`v-model` 和语义事件；组件只持有输入草稿、展开态、hover、
  focus、拖拽中位置等局部瞬时 UI 状态，不建立全局 store，不暗藏业务缓存、网络请求、持久化或跨业务 timer。
- 使用正确的 HTML 元素、label、role 和 `aria-*` 关系；键盘操作、焦点可见性、禁用态、关闭与焦点归还必须与
  组件语义一致。不能用仅鼠标可达的 `div` 模拟按钮，也不能把无障碍名称固定成某个业务文案。
- 只实现真实场景，不为猜测中的未来需求加入 fallback、模式开关或大而全配置。两个用例的行为确实不同且都稳定时，
  才建立有语义名称的 variant；差异属于业务时由 wrapper 或 slot 组合，不把组件扩张成上帝组件。
- 新组件必须定义它真实适用的状态，包括默认、hover、focus-visible、active、disabled、open/closed、loading、empty、
  error 中的相关子集。不存在的状态不要为了清单制造；存在的状态不能留给各消费者各自补样式。
- 抽取既有组件时只移动 owner，不改变 UI、UX、文案、交互、动效、焦点、滚动或加载时序。发现 bug、可访问性欠账
  或更合理的新设计时单独登记；涉及默认行为、危险动作、键盘语义、动效或信息层级变化的事项必须作为产品变更决策，
  不能夹带在组件抽取中。

### 3. 公共 API 合同

- props、events、slots、公开 types、默认值和必填性必须严格类型化；禁止 `any`、不安全断言和手写近似声明。
  公共类型放在对应 feature 的 `definitions/`，实现和导出引用同一份事实。
- API 使用 UI 语义命名，不暴露业务对象、Host store 结构、内部 DOM 层级或实现库类型。组件只接收完成展示和交互所需
  的最小数据；复杂业务对象应由调用方先投影成公开 option/value/section 等窄合同。
- 值更新必须有唯一、可解释的时机。`update:modelValue`、提交事件、取消事件和关闭事件不得重复表达同一结果，也不得
  让消费者猜测 blur、Enter、outside-click 或卸载是否会提交。
- 普通内容优先使用 props；需要调用方拥有结构或业务 UI 时使用命名 slot；需要复用浏览器事实时使用窄 port。
  不要用自由 HTML 字符串或任意 callback 绕过 Vue 组合与内容安全。
- 扩展顺序固定为：已有语义 prop/variant → slot → 明确节点的 `classNames`/属性映射。只有多个真实消费者需要稳定
  定制同一内部节点时才增加扩展面；内部 selector、DOM 顺序和 transition name 默认均为私有实现。
- `class`、`style`、`aria-*` 和 `data-*` 落在哪个真实节点必须明确。组合控件若不能安全自动透传，应关闭
  `inheritAttrs` 并提供命名清晰的 root/control/button attributes 或 class 合同，不能静默丢失属性或落到错误节点。
- 新能力优先进入现有 feature 入口。只有运行环境、依赖闭包或交付策略确实不同，才新增 package subpath；禁止为了
  文件分类制造公开入口。删除、重命名或改变交互语义必须按本包版本规则处理，不保留旧 API 转发层。

### 4. 视觉、样式与布局

- 颜色、间距、圆角、阴影、字体、层级、动效和状态视觉按[设计规范](./docs/design.md)消费现有 semantic/component
  token。只有跨业务语义稳定且现有 token 无法表达时才新增 token；原始色值只允许出现在 foundation/theme owner，
  业务内容色不得上移。
- 新增 token 必须在 `light`、`dark`、`moon-blue` 中语义一致且集合闭包完整。组件不得读取主题 store、判断主题 ID、
  依赖 Host 主题 class，或让插件覆盖 package 保留 token。
- 样式必须由组件所在 feature 拥有并汇入唯一 [`styles.css`](./src/styles/styles.css)；组件和插件都不得再次导入或复制
  package CSS。禁止 `scoped` style、Host/domain CSS 反向补丁和业务对 package 内部 selector 的覆盖。
- 组件必须自包含必要的 `box-sizing`、字体继承、line-height 和原生 appearance，不依赖 Host reset。禁止新增
  `*`、`html`、`body` 或裸 `button/input/select/textarea` 等无 owner 全局规则。
- 新增内部 class、transition name 和 keyframes 必须使用 Renderer UI 包级命名空间；推荐
  `linnya-ui-<feature>-*`。既有迁移名称不因此自动成为公共 API，也不得复制为第二套选择器。通用状态类（is-selected、
  has-children、can-scroll-left 一类）一律带 `linnya-ui-` 前缀，写成 `linnya-ui-is-selected`：边界门禁禁止插件 CSS 使用包内出现过的
  类名，裸的通用状态名一旦进包，插件就再也不能给自己的元素用这个名字。由调用方挂的状态类（看板、详情栏）以常量导出，不手写字符串。
- 根组件不得假定 AppLayout 尺寸、侧栏宽度、编辑器缩放或固定页面背景。需要尺寸、容器边界或滚动 owner 时由公开
  合同明确表达，并在小视口、内容增长和长文本下保持可访问。
- 跨 owner overlay 只能使用 `--linnya-ui-layer-*` 和 `rendererUiOverlayLayer()`；禁止新增任意大 `z-index`。
  Teleport 后的主题、层级、焦点和样式闭包必须与原位置一致。
- 动效必须说明触发条件、结束状态和中断行为。新增动效同时定义 `prefers-reduced-motion` 语义；迁移既有动效时保持
  原样，不能借抽包改变节奏或减少动效。

详细视觉约定继续遵循 [Renderer 样式指南](../../apps/renderer/app/styles/guide/style-guide.md)。README 登记的公开
token、surface class、root extension class 和 data attribute 才是 CSS API。

### 5. 文案、图标与依赖边界

- 组件自身真正跨业务的默认文案进入 `/localization` 的 message catalog，并同时提供正式 fallback；业务标题、实体名、
  错误解释和操作结果由调用方传入或通过业务 resolver 解析。完整规则见
  [Renderer 本地化](../../apps/renderer/app/localization/README.md)。
- 无业务语义的平台图标从 `/icons` 复用。品牌图标、业务实体图标和只随某个插件演进的图标留在真实 owner；禁止在
  新组件模板里复制已有 SVG。
  图标根节点（`.linnya-ui-icon`）没有显式尺寸时默认 `1em`，不会按 SVG 的默认 300×150 撑开；尺寸由 `shared-icon--em / --full / --fit`、
  业务选择器或图标自带的 `width` / `height` 属性决定，默认规则是零优先级，这些都优先。
- 包根和 UI feature 只允许 Vue public API、DOM/browser API、包内稳定切片和已审核的 browser-safe runtime 依赖。
  新增第三方依赖必须证明不能由现有能力表达、浏览器安全、许可证可接受，并进入 package runtime dependency 与
  tarball 验证；不能把 Host 已安装依赖当作隐式可用。
- 浏览器环境差异通过窄 port 注入事实，不得扩张为 Host service locator。`/font-stack` 等纯叶子入口继续遵守自己的
  更窄依赖闭包，不能因为根入口需要 Vue/DOM 就放宽限制。

### 6. 目录、测试与交付

新能力按语义归入 `src/features/<capability>/`。根据实际需要使用 `definitions/`、`functions/`、`orchestration/`、
`ports/`、`ui/`、`styles/`；只在单个 feature 内复用的实现留在该 feature 内，禁止新增 `utils`、`helpers`、
`common`、`service` 或新的顶层 `components` 杂物目录。一个组件的类型、纯规则、Vue UI、样式和行为测试应由同一
feature 拥有。

新增或抽取公开能力至少完成以下验收：

1. 为真实交互合同补行为测试：值更新、提交/取消、键盘、focus、disabled、outside-click、Teleport、滚动、拖拽等
   只覆盖组件真实支持的子集。测试业务结果和无障碍不变量，不锁 padding、具体颜色、README snapshot 或大面积 UI snapshot。
2. 在三个内置主题和真实相关状态下人工检查；抽取任务还要在每个 Host/官方插件消费者中对照迁移前的 UI、UX、文案、
   键盘、滚动和动效，独立 harness 不能替代真实页面验收。
3. 更新 feature/style 聚合、公开 index 和类型导出。新增或改变公开入口时，同时更新 `package.json` 与
   [`rendererUiRuntimeEntryCatalog.mjs`](../../scripts/build/renderer-ui-runtime/rendererUiRuntimeEntryCatalog.mjs)；Host provider、
   plugin protocol、external map 与 import map 继续从该 catalog 投影，并由现有一致性测试对账，不得另建手写入口表。
4. 更新本 README 的公开入口、[使用指南](./docs/usage-guide.md) 和 [CHANGELOG](./CHANGELOG.md)，说明适用与不适用场景、
   状态所有权、扩展面、可访问性、已知限制和真实迁移影响，并按 [发布检查表](./docs/release-checklist.md) 判断版本级别。
5. 运行 `pnpm --dir packages/renderer-ui run gate`。涉及 Host 或插件消费者时，再运行 frontend build、受影响插件
   typecheck/build/artifact smoke 和 Renderer UI runtime boundary 门禁；新增 subpath、runtime dependency 或交付方式时必须
   扩展 packed consumer smoke。
6. 抽取完成后删除原实现、CSS、re-export、alias 和临时 facade，并用搜索确认没有生产 deep import 或内部 selector
   覆盖。若不能一次完成单一 owner cutover，该能力不得以“已抽包”状态交付。

提交评审前，作者必须能用大白话回答：谁在复用、共同语义是什么、业务边界在哪里、状态由谁拥有、键盘和焦点如何
工作、样式如何扩展、哪些是公共合同、哪些是私有实现、怎样验证 Host 与插件没有回归。任一问题没有明确答案时，
先把能力留在原 owner 或补设计，不通过增加开关和 fallback 推迟决定。

## 整页页头

`PageSectionHeader` 有大小两档，由 `size` 选择。

- `default`（大号）：22px 标题，可带一句说明和主要操作，用于知识库、插件、定时任务这类以浏览和新建为主的整页。
- `compact`（小号，自 3.49.0 起）：18px 标题与图标按钮同一行，页签紧跟在下面，用于总览这类内容密集、经常打开的整页。不写说明，操作只放图标按钮。

`icon` 插槽在标题前放一个 20px 图标，与侧栏入口用同一个。`titleSize="compact"` 只缩小字号、不改留白，用于面板分区。

`SegmentedTabs` 的 `size` 默认 `default`（12px，选中文字为强调色），`page` 为 14px，选中文字为主文字色，两者共用同一根强调色指示线。

## 按钮

`BaseButton`（自 2.6.0）是所有按钮的唯一视觉 owner：七种语义 variant（primary、secondary、ghost、plain、danger、tint、outline；`soft` 自 3.6.0 起弃用并按 tint 渲染，下一个 major 删除）、作用于 outline 与 plain 的 accent / info / neutral / danger tone（ghost 只认 danger，自 3.21.0：错误色文字常显）、与 `--control-height-sm/md/lg` 对应的三档尺寸、胶囊形与占满宽度。组件只拥有展示、原生禁用与焦点环，不理解保存、提交或加载等业务状态；调用方通过 `disabled` 和文案投影进行中的状态。图标通过 `icon` 插槽放入 14px 槽位并对辅助技术隐藏，按钮文字或 `aria-label` 是可访问名称。普通属性、`aria-*`、`data-*`、`class`、`style` 与事件都落在唯一的原生 `button`；业务只能定制外围位置与宽度，不覆盖 `.linnya-ui-button*` 内部选择器。

`IconButton`（自 2.6.0）是纯图标按钮的视觉 owner：xs / sm / md / lg 四档外框与图标尺寸、ghost / subtle / overlay 三种底色、neutral / danger tone 与强调色浅底的 `active` 态。`label` 必填并同时作为 `aria-label` 与悬停提示（共享提示服务绘制，自 2.8.0 起不再使用原生 `title`；需要附加快捷键时传 `tooltipText`）；模板 ref 通过暴露的 `element` 取得原生按钮供浮层定位，函数式 ref 使用 `resolveIconButtonElement`。会 hover / 选中的行可把 `--linnya-ui-icon-button-hover-bg` 设为 `var(--linnya-ui-icon-button-hover-bg-raised)` 让按钮再高一层，除此之外业务不覆盖 `.linnya-ui-icon-button*` 内部选择器。编辑器格式工具条继续使用 `ToolbarButton`。

`LinkButton`（自 3.47.0）是行内文字按钮的唯一视觉 owner：无内边距、无边框、透明底，字体、字号、行高与对齐继承外层；自带 `min-width: 0`、`max-width: 100%` 与单行文字截断，`icon` 和 `trailing` 插槽放行首或行尾装饰性图标（对辅助技术隐藏）；提供 `inherit` / `secondary` / `muted` / `accent` 四种 `tone` 与 `none` / `hover` / `always` 三种 `underline`（下划线只画在文字上，不划在图标下）；焦点环画在文字外侧，外层裁切内容时要留出它的位置（见[使用指南](./docs/usage-guide.md#linkbutton)）；`disabled` 走原生语义。根节点是原生 `<button type="button">`，属性、事件与 `class` 落在它上面，模板 ref 通过 `element` 取得原生按钮。业务不覆盖 `.linnya-ui-link-button*` 内部选择器。

`ActionButtons` 由两个 `BaseButton` 组成，保留原有 props、事件与插槽；主操作 default / danger / accent 分别对应 primary / danger / tint，次操作 filled / ghost / plain 对应 secondary / ghost / plain，并在组内保证 80px 最小宽度。选择哪种层级、怎样组合见[设计规范](./docs/design.md#92-按钮)。目前消费者包括知识库页面与设置、项目知识库关联、设置页（存储空间、内存诊断、添加模型）、文档历史、编辑器面板（公式、图片尺寸、引用、查找替换、块历史、Review）、对话卡片、命令输入对话框、项目列表空态，以及全部 `ActionButtons` 使用方。

## 范围滑块

`CustomSlider`（自 2.3.0）属于 `number-entry`，与精确数字输入共享能力边界。它只消费受控数值、min/max/step、disabled 和 `default|compact` 密度，在原生 input 事件时发出一次数值型 `update:modelValue`。轨道进度由 props 派生，外部更新不反向提交；键盘步进、Home/End 和指针行为由原生 range 承担。业务拥有单位、标签、取值规则与保存流程。

`default` 保留设置表单的较大滑钮，`compact` 保留画布工具条密度，也适用于内嵌颜色编辑。组件统一拥有三个主题、hover/active、focus-visible、disabled 和 reduced-motion；调用方以 label 或 aria-label 命名。`class`、布局 `style`、id、aria/data 属性均落在唯一原生 input。只允许通过业务 class 定制外围尺寸，不覆盖内部滑钮/轨道 selector 或 `--linnya-ui-slider-*` 私有变量。

目前消费者为 Editor AI 设置、Slides 缩放和 Slides 自定义颜色；没有新增全局 store、Host 依赖或手写 pointer capture。它不支持双端区间、垂直轴或业务提交/取消。完整合同见[使用指南](./docs/usage-guide.md#customslider)。

## 浮动工具条

`FloatingToolbar` 是受控的纯 UI 表面，`ToolbarGroup` 拥有紧凑分组及分隔线。业务组件通过 slot 提供控件；`show` 与 `position: { top, left }` 均由调用方提供，坐标属于调用方的定位容器。组件不自动 Teleport、不读取选区、不修改焦点、不默认阻止鼠标或键盘。class/style/aria/data 与事件监听落在唯一根元素；公开实例的 `element` 可用于实际尺寸测量。

工具条与分组的默认 gap 均为 4px；非末尾组的分隔线宽 1px、高 16px，自身左右 margin 各 2px，因此线到相邻控件边缘各为 6px。分组可通过 slot 嵌套，以复用同一分隔线；最后一组不产生尾线。Editor 文本／表格工具条与 Slides 共用此规则，业务不再手写 divider 或覆盖分隔线间距，也不开放任意间距参数。

Editor 在自己的容器上保留 mousedown 选区策略，并使用业务标记识别自己的表面。含原生输入的消费者不继承这一策略。显示条件、选区几何、越界定位和业务命令属于各自 owner；不要把 Editor extension、registry 或 Slides 作者合同送入共享包。Editor 内容色板、修订动作以及 Slides 的作者能力仍留在对应业务 owner。

工具条默认使用普通容器语义，业务可提供 aria-label／role；若使用 toolbar role，必须同时提供符合该语义的键盘交互。基础外观只有一个 CSS owner，业务只定制公开根元素的外围布局及 slot 内容。

`ToolbarButton` 提供 Editor 既有的紧凑按钮密度、hover/active、focus-visible 和 disabled；业务提供 label、active、disabled 与 slot。`ToolbarColorButton` 复用该按钮的紧凑图标宽度，不为颜色入口额外增加左右留白；`text` 使用 A＋色条，`background` 使用同款 EditIcon＋色条，Editor 的文字／高亮和 Slides 的文字／填充共享实现。颜色入口要展开色板时，把同一个符号 `ToolbarColorSymbol`（自 3.26.0，`kind` 与 `color` 同上）放进 `ToolbarMenuButton` 的按钮插槽，箭头、展开与关闭交给菜单按钮。调用方传入已解析 CSS color 和 expanded，不把业务颜色枚举、色板或编辑命令送入包内。原生属性、aria/data 和事件均落在按钮根节点；不阻止鼠标聚焦，不自建图标副本。

`ToolbarMenuButton`（自 3.25.0）是工具条上的下拉按钮：`ToolbarButton` 触发，标准下拉箭头展开时与 `CustomSelect` 触发器同一动效转半圈，菜单整包移到 body，由 `useAnchoredPosition` 贴着按钮下方 8px 弹出（自 3.26.0，此前 4px；`align` 取 start／end），放不下翻到上方。入场从贴着按钮的那个角长出来（左对齐取左角、右对齐取右角，翻到上方换成下沿的角），关闭时按共享退场淡出，退场期间旧菜单不可交互。`options` 给出 `CustomSelect` 的动作菜单（`select` 事件交出选中值，禁用项可带 `disabledReason`，`modelValue` 与 `showSelectedCheckmark` 给标题级别这类“选中一项”的菜单打勾）；`panel` 插槽换成自绘面板（如色板、链接输入框）时按对话框语义打开并先聚焦面板里带 `autofocus` 的元素（没有就聚焦面板），插槽参数 `close` 关闭并把焦点还给按钮。`open` 事件在展开前发出，调用方在这里准备面板草稿（如记下选区、读出当前链接）。`active` 让按钮在其代表的状态生效时常亮。Esc 关闭并还焦点；点外面、菜单以外的滚轮与窗口尺寸变化只关闭。`arrow: false` 用于图标本身已表示“更多”的按钮。业务不要在 `ToolbarButton` 里手写向下箭头拼下拉，`linnya-reuse/no-toolbar-menu-chevron` 会拦下。

菜单移到 body 以后不在工具条的 DOM 里。展开时按钮带 `aria-controls` 指向菜单层，`containsWithControlledPopups(container, node)`（自 3.26.0）据此判断一个节点算不算“在工具条里”：在容器内，或在容器里某个展开按钮所控制的元素内。浮动工具条判断“点到外面就收起”、交接输入焦点时用它，点菜单里的选项不会先把浮条关掉。

## 版本与发布

`1.0.0` 是 JS、CSS、token、主题、overlay 与 scroll 的首个稳定共同基线；`package.json.version` 与
`/version` 的 `RENDERER_UI_VERSION` 必须一致。删除/重命名公开能力、改变必填性、事件 payload、slot、交互语义、
主题 selector 或公开 token 语义都属于 major；向后兼容新增属于 minor；不改变合同的实现修正属于 patch。

renderer 插件必须让 `package.json.peerDependencies['@linnya/renderer-ui']` 与
`plugin.json.compat.rendererUi` 使用同一 range，开发依赖使用 `workspace:*`。组件、图标、本地化、scroll、theme
等 JS runtime 入口在插件 artifact 中保留 `plugin://host/renderer-ui/*` external，由 Host 提供单一 runtime；
`/font-stack` 纯叶子入口由插件与 hidden worker 直接 bundle，不依赖 Host 协议。兼容 patch/minor 不要求重建仅使用
Host external 的插件；改变已 bundle 纯叶子行为时必须按实际 artifact 影响决定是否重建。不兼容 major 会在商店检查、
远程安装和运行时加载三条链的任何 JS/CSS 副作用前被拒绝。

Linnya 已进入开源筹备期，因此不建立临时私有 GitHub Packages 渠道。`Linnya` 是产品名，当前 `@linnya` 是
workspace/runtime 的产品逻辑 namespace，不是 GitHub 或 npm 身份声明。已确认的 D7-C 要求首次开源只在本公共仓中开放本包源码、文档和边界门禁；
本包在开源前后都保持 `@linnya/renderer-ui`、workspace-only 与 `private: true`，不发布公共 npm package。

真实 tarball consumer gate 继续验证 public exports、DTS/CSS、Vue runtime 与无 Host 偶然依赖，但该 tarball 是 CI/官方装配的验证产物，不自动上传 npm 或 GitHub Release。未来如出现真实仓外 consumer，必须通过公开 issue / PR 明确 registry、scope、版本承诺和运营 owner。
公开边界以根 [README](../../README.md)、[开发指南](../../docs/development/README.md) 与[文档治理规则](../../docs/documentation-governance.md) 为准。
变更版本时必须按 [版本与装配检查表](./docs/release-checklist.md) 执行，并更新 [CHANGELOG](./CHANGELOG.md)。

## Overlay 层级

跨 owner 浮层统一使用 `--linnya-ui-layer-*` token；JS 定位使用 `rendererUiOverlayLayer()`，不得在 package 组件或插件全局浮层中另写任意大数。当前 token 只把迁移前层级命名化：inline menu 100、picker 120、popover 与 status 1000、floating panel 1001、modal 2000、alert 与 portal menu 2100、image preview 3000、tooltip 4000。

Alert 与 portal menu 同为 2100，视觉前后仍由同层 DOM 顺序决定；Escape、遮罩点击与焦点的先后由下文的浮层栈决定，不靠 z-index。禁止借 token 重排前后关系。

`Modal` 只拥有通用遮罩、标题、关闭入口、视口尺寸约束、`content|internal` 滚动模式和可选 footer；业务表单与流程继续归调用方。自 2.8.0 起进出场由遮罩淡底色与弹窗本体缩放（`--modal-*` token）组成，正文滚动时不加分隔线。自 3.9.0 起四边边距由 Modal 统一为 `--modal-inset`：默认滚动模式下正文与 footer 的左右、底部边距归 Modal，调用方只写上下间距；`internal` 模式下调用方根节点用 `var(--modal-inset)` 写左右边距并占满宽度（规则见 [设计规范 9.5](./docs/design.md#95-弹窗)）。自 2.7.0 起，可通过 `title-extra` 插槽在标题旁放来源或状态标签，标题本身的字阶和长标题换行仍由 Modal 拥有。`AlertDialog` 保持现有确认/取消/关闭事件投影，并支持结构化 section 和风险文案；危险样式优先由 `isDangerousAction` 明确声明，当前仍保留既有中英文文案推断以确保迁移等价。`ImagePreviewModal` 的 `classNames` 只向 overlay 和 image 节点注入业务命名空间 class，不把内部 selector 变成公共 CSS API。自 2.8.0 起可传入 `sourceElement`（缩略图或包着缩略图的按钮，调用方用 `useImagePreviewSource()` 在点击处记录），大图从缩略图展开、关闭时缩回；不传或不满足条件（缩略图离屏、浏览器不支持、减少动态效果）时保持淡入淡出。

### 浮层栈

`/features/overlays` 为每个窗口维护一份按打开顺序排列的浮层栈（Escape 自 3.12.0、焦点自 3.14.0，3.16.0 起合并为一份并接管遮罩点击）。Host 与插件共用同一个 renderer-ui 单例时也共用这一份。整个 document 只装一组监听：keydown、focusin，以及 window 捕获阶段的 pointerdown；最后一层出栈后移除。

入栈的有两类：

- 模态层：`Modal`、`AlertDialog`（经内层 Modal）、`ImagePreviewModal`，以及保留自有 DOM 的业务模态浮层。后者（当前是 Host 的 SettingsModal）调用公开的 `useModalOverlay({ active, containerRef, onEscape, onBackdropClick })`，容器需要 `tabindex="-1"`，遮罩元素绑定返回的 `backdropListeners`。
- 临时浮层：`CustomSelect` 自动模式、`BaseDropdown`（自 3.17.0）、`SimpleDatePicker` / `TimePicker` 面板，经公开的 `useEscapeLayer({ active, onEscape })` 入栈；外部点击仍由它们自己关闭。

规则：

1. Escape 只交给最上面一层。该层 `closeOnEsc` 为 `false`（如处理中）时接住但不关闭，也不穿透到下一层；`AlertDialog` 没有自己的 Escape 分支，一次按键只发出一次 close/cancel。
2. 遮罩点击只给最上面一层：按下和松开都在遮罩本身，且按下那一刻本层在最上面，才算点了遮罩。弹窗里开着下拉或日期面板时，第一次点遮罩只关面板；在弹窗里按下、拖到遮罩上松开不关闭。“按下那一刻”在 window 捕获阶段记录，所以按下即关闭的面板也不会连带关闭弹窗。
3. 焦点只由最上面的模态层管理：打开时把焦点移进来（业务已经放好就不动），Tab 在弹窗里循环，焦点落到被盖住的内容上时拉回来，关闭后还给打开前的位置。由菜单项打开的弹窗，“打开前的位置”是菜单的触发器：`CustomSelect` 在执行选项动作前先把焦点放回触发器（WAI-ARIA 菜单按钮的约定；菜单是自管开关的手动模式时，触发器是 `externalTriggerRef`），否则弹窗记下的是随菜单卸载的选项按钮，关闭后焦点落到页面上。“被盖住”看 DOM 顺序：弹窗里打开的下拉、日期面板挂在 body 上、排在弹窗之后，自己管焦点。
4. `AlertDialog` 的 Enter 只在它位于最上面时响应，默认执行确认，`defaultAction: 'cancel'` 改为默认取消；挂载时就可见的确认框同样响应。
5. 输入法组字中的按键（`KeyboardEvent.isComposing`）归输入法：浮层栈、`AlertDialog`、`CustomSelect` 面板与 `ToolbarMenuButton` 都不处理。业务自己监听 Enter / Esc 的输入框按同样的判断跳过，拼音选字时按回车或 Esc 不能提交、检索或关闭。

业务不得再各自监听 document 的 Escape、写 Tab 循环，或用 `@click.self` 关闭模态浮层。`useModalFocus` 自 3.16.0 起弃用：它只管焦点，Escape 对它透明、也不处理遮罩，下一个 major 删除。

只读查询 `isModalOverlayOpen()`（自 3.17.0）告诉 Host 现在有没有模态层。Host 作用于页面的全局快捷键（标签栏的切换、关闭、重新打开，保存文档，打开查找面板）在弹窗开着时不处理；接住还是放行由 Host 按快捷键决定，renderer-ui 不反向调用 Host。

背景不设 inert：遮罩已经挡住指针，焦点由栈圈住。页面上的临时浮层（标题栏工具、编辑器的引用 / 修订 / 历史浮层、Slides 右键菜单等）不入栈，仍自己处理 Escape 与外部点击：弹窗盖住页面后指针碰不到它们，它们也不会从自己打开弹窗而保持打开，所以不会与弹窗真实叠放。开在弹窗里、或打开后会叠上弹窗的临时浮层必须入栈。`TextPopover` 本身不响应 Escape，没有入栈。

## 日期与时间

`MonthCalendar` 是平铺的月历：周一开头、固定 6 周，换月和切到月份选择时高度不变；点标题切到月份选择。`selectable: false` 时只用来看，可以翻月、不能选日；`minDate` 之前、`maxDate` 之后的日子淡显且不可选（只比较年月日）；`isMarked` 标出调用方指定的日期，标注规则属于业务；`v-model:month` 是当前展示的月份（挂载时也报告一次），调用方可以按月取数，也可以切到别的月份；不传时展示选中日期或今天所在的月份。整个月历只占一个 Tab 位，方向键按天移动，Home/End 到本周首尾，PageUp/PageDown 换月。

`SimpleDatePicker` 由图标打开日期面板，面板内容就是 `MonthCalendar`；选中日期只替换年月日，保留原有时间。需要把当前日期或范围直接写在按钮上时，用 `trigger` 插槽换掉图标，文字同时是按钮的可访问名称，`align="start"` 让面板左对齐。业务需要调整触发器视觉时只能通过 `classNames.trigger` 注入自己的命名空间 class。

`TimePicker` 是可以直接输入的时间框：9、930、0930、9:30 和全角冒号都认，回车或离开时生效，认不出或超出一天就退回原值。点开是半小时一格的列表，选中即生效；列表以外的分钟直接输入，已有值不舍入。生效时只替换时分并清零秒与毫秒，没有变化时不发事件。

`RecurrenceFields` 是周期的编辑行：重复方式与钟点一行，随方式出现每隔几小时与第几分钟、星期按钮组、每月几号（1–28 号与最后一天，避免小月不跑）或自定义写法输入框。它受控，每次改动发出完整的新草稿 `RecurrenceDraft`；草稿和合同之间的转换、一次性任务的日子、下次运行预览与校验都归调用方。组件是多根节点、不包外层元素，行距由调用方的纵向布局决定；可选的小时间隔由调用方以 `hourlyIntervals` 传入，草稿的间隔类型随之收窄。

日期和时间面板都挂在 body 上按视口定位（与 Portal 下拉一样由 `useAnchoredPosition` 贴着触发器摆放），不受祖先滚动容器裁切；点面板以外的地方关闭，Escape 参与浮层归属，在弹窗里只关面板。

## 颜色选择

三个组件按用途组合，不要另画色块网格或取色面板：

| 组件 | 用途 |
| --- | --- |
| `ColorSwatchGrid` | 一组可单选的色块；只管排布、当前项、提示和键盘 |
| `ColorPickerPanel` | 背景与文字两组色板叠放的面板，按业务色板定义解析文案和主题色 |
| `ColorEditor` | 自定义颜色：取色区、色相条、HEX 输入与取消/应用；浮层的位置和关闭时机归调用方 |

- 形状表达用途：`round` 是文字、图标、线条颜色，`square` 是背景与填充。
- 去掉颜色放在第一格（`emptyOption`）：背景用斜线空格，文字用实际的默认文字色，不在面板底部另放清除按钮。
- `modelValue` 传 `null` 标第一格，传 `undefined` 表示所选内容颜色不一致，不标当前项。
- 面板放进弹出层时给 `ColorSwatchGrid` 传 `autofocus`，打开后方向键马上可用。

业务色板以 `ColorPickerOptionDefinition<LabelKey>` 定义，通过 `createColorPickerOptions` 构造；业务 catalog 使用 `labelResolver` 解析自己的文案键。`--block-*` 等内容颜色、色板顺序、标题与清除语义仍由 Editor、Sheet 等真实 owner 决定，不属于 package token 或本地化 catalog。浅色背景的色块用 `edgeCssVar` 给同色相的描边。

需要比较持久化业务值时使用 `by-value`；业务状态保存解析后的主题色时使用 `by-resolved-hex`。后者通过当前 CSS 变量解析颜色，并在变量缺失时使用 option 的显式 `fallbackHex`。业务不得覆盖 `.shared-color-picker-panel*`、`.linnya-color-*` 内部 selector。

## 可拖拽面板

有多个同类容器时向 `DraggablePanel` 传 `getContainer`，定位、拖动和调宽时会重新读取当前实例的边界。它优先于全局 `containerSelector`，返回空或无可测尺寸时使用窗口边界。

`DraggablePanel` 支持五种初始位置、数字或四边 position offset、可选容器边界、固定/auto 尺寸、拖拽和左右边缘调整宽度（3.8.0 起不再提供高度与角落手柄，手柄悬停只换光标、不画色条）。`variant="mini"` 保留轻量筛选/查找面板的既有密度；auto 宽度会隐藏宽度手柄。3.9.0 起面板四边同距 `--floating-panel-inset`，`height="auto"` 时高度完全由内容决定。组件继续阻止根节点和拖拽手柄的 `mousedown`/`touchstart` 冒泡，避免画布把面板交互误判为框选、节点拖拽或平移。

普通原生属性会落在面板根节点；业务需要交互标记时由自身显式传入。指定内部节点的业务样式只能通过 `classNames.header/title/closeButton/body` 注入业务命名空间 class，不得覆盖 `.draggable-panel .panel-*` 等内部 selector。位置与 resize 规则同时以纯函数公开，供不渲染 Vue 的边界测试和同语义编排复用。

## 界面时序

渲染端（Host、本包、插件 renderer）不直接调用 `setTimeout`、`setInterval`、`requestAnimationFrame`、`requestIdleCallback` 与 `queueMicrotask`，由 ESLint 检查，旧用法记在 `eslint-suppressions.json` 里只减不增。直接调用的问题是组件卸载后它照样执行，而且常被用来“推迟一下”掩盖时序问题；名字说明意图的封装让读者知道为什么要等。

| 要做的事 | 组件 setup 里 | 组件外 |
| --- | --- | --- |
| 延迟、防抖、节流、自动关闭、悬停意图 | `useTimer()` | `createTimer()` |
| 轮询、时钟 | `useRepeatingTimer()` | `createRepeatingTimer()` |
| 滚动、拖拽、尺寸变化时每帧合并一次 | `useFrameBatch(cb)` | `createFrameBatch(cb)` |
| 动画、平滑进度 | `useFrameLoop(cb)` | `createFrameLoop(cb)` |

`use…` 把取消挂到当前组件（或 store 等 effect scope）上，卸载时自动执行，只在 setup 里调用。`create…` 不做任何绑定，由调用方在自己的收尾里 `cancel` / `stop`，用于模块级单例、编排函数和类；这样全局编排不会因为某个组件卸载被意外取消。`Timer.start` 会取消还在等待的上一次（相当于重新计时），`startIfIdle` 在等待中时保持原计时，用来做“最多每隔多久一次”。

浏览器有空闲时才做的可选工作用 `onBrowserIdle(cb)`，返回取消函数。

读布局或开始一段过渡用 `onNextFrame(cb)`；等初始样式画到屏幕上之后再触发过渡用 `onNextPaint(cb)`（两帧）。二者返回取消函数，不随组件卸载取消；`await nextFrame()` / `await nextPaint()` 是 Promise 写法。没有 `requestAnimationFrame` 的环境（Node 测试等）用定时器代替。等若干毫秒用 `@linnya/foundation` 的 `sleep`；Vue 的 `nextTick` 照常使用。

如果只是想推迟一下等某个状态生效，先找到它真正就绪的信号（事件、Promise、watch），不要用定时器猜时间。

## 代码运行预览

`CodePreview` 在沙箱里运行一段 HTML 或 SVG，供文档代码块、对话正文和决策卡共用；`canRunCodePreview(language)` 判断要不要给出运行入口。组件挂载即运行、卸载即停止，因此使用方要等用户点击才挂载，不能在打开内容时自动运行；内容还在流式输出时不给入口。

代码按不可信内容处理：iframe 只有 `allow-scripts`，在独立来源里运行，读不到应用页面、存储和应用能力；内容安全策略写在代码之前，禁止联网，外面再套一层只有策略的框架，拦下代码把框架跳转到外部网站；图片和字体只认写在代码里的数据地址。代码引用了网络资源时底部会说明不会加载。不要为了让某段代码跑起来放宽这两处，需要联网的页面请用文件链接交给浏览器打开。

## 悬浮提示

`HoverTooltip` 与 `IconButton` 的 `label` 只承载简短、不可交互的说明，二者由同一个共享提示服务绘制：服务在 `document.body` 下维护一个全局气泡（`.hover-tooltip`，tooltip 4000 层级），按事件委托服务带 `data-linnya-tooltip` 的元素，不给触发器包额外元素。真实指针移动到触发器时显示（首次等待 500ms，在相邻控件之间或提示刚消失 300ms 内无延迟）；键盘导航形成 `focus-visible` 时立即显示；触摸移动不显示；点击触发器或按 Esc 收起。窗口失焦会清除当前提示和输入来源，重新激活窗口本身不会恢复旧提示，必须等待下一次真实指针或键盘输入。默认放在触发器下方、8px 间距、水平视口约束，下方放不下而上方放得下时自动翻到上方；`IconButton` 不再使用原生 `title`。任何元素加上 `data-linnya-tooltip="文字"`（可选 `data-linnya-tooltip-placement`、`data-linnya-tooltip-offset`）即可获得同一套提示；提示只用来补全被截断的文字时再加 `data-linnya-tooltip-truncated-only`，弹出前量元素与其后代的横向溢出，文字完整就不弹（不判断多行截断），Host 在应用根组件调用 `useHoverTooltipService()` 启动服务；自己写样式的图标按钮用这个属性替代 `title`，并同时提供 `aria-label`。

包内只监听标准 browser 事件，不读取 Electron preload。Electron Host 在 app composition 中通过 `HOVER_TOOLTIP_WINDOW_FOCUS_PORT_KEY` 提供 `HoverTooltipWindowFocusPort`；Host 组件树中的插件自然继承该 port，无需也不得自行接触 Electron。独立 browser consumer 未注入时直接使用 browser-only 语义。该端口只传递窗口焦点事实，不得扩展为 Host UI 状态或权限入口。

## 通知展示

宿主业务通过 [app/notification](../../apps/renderer/app/notification/README.md) 的 `useNotificationStore` 发通知，插件用 `showWorkspaceNotification`。Host 统一管理队列、按类型计时、后台状态与位置。只有全局通知区渲染 `NotificationBar`。

`NotificationBar` 接收 `visible`、`message` 和 `type`。四种类型都用中性浮层底和主文字色，状态色仅用于图标。正文最多四行。`actionLabel` 提供操作按钮文字，提醒和报错另有关闭按钮。组件分别发出 `action`、`close` 和 `pauseChange`，不读 Pinia、不启动倒计时。错误以 `alert` 播报，其他类型使用 `status`。

自 3.42.0 起，`position` 的 `stack` 模式由通知区统一定位。独立消费者仍可用 `fixed`（默认）或 `container` 配合 `right`、`bottom` 定位。既有 `#actions` 插槽替换整组按钮，避免叠加两个关闭入口。

复制按钮使用包根的 `useCopyFeedback`。传入空闲值，读取 `feedback`，复制完成后用 `show` 提交状态。重复复制从最后一次重新计两秒，组件卸载后迟到的异步结果不会重启计时。转存等区分请求阶段的按钮可用 `useActionFeedback` 管理操作状态和恢复时间。

文本输入控件把传入的普通 `class` / `style` 应用在组件根节点。业务 owner 如需在保持控件行为与结构不变的前提下调整原生 `input` / `textarea`，只能通过 `control-class` 传入自己的命名空间 class；`.tt-text-field__*` 等 package 内部 selector 不是扩展 API。`applyTextareaAutoResize` 供确实不能使用 `CustomTextarea` 的原生 textarea 场景复用，不包含业务状态和滚动策略之外的编排。

CustomNumberInput 同样把普通 `class` / `style` 留给根节点，原生 number input 只通过 `input-class` 扩展。`variant="panel"` 保留浮动面板外观；`inline-menu` 只服务 Renderer UI 内部的 CustomSelect 行内数字项，不应被业务页面用来表达新的视觉语义。

## 导航列表

`NavList` / `NavListItem`（自 3.23.0）拥有侧栏入口、设置窗导航与主从列表条目这一种行的通用外观：行高、间距、
悬停、选中、键盘焦点环、行首图标与行尾次要信息。行是原生按钮，调用方传的 `role`、`aria-*`、`tabindex` 与事件
原样落在按钮上，所以同一种行可以是导航按钮、页签或列表选项，语义与键盘编排都归调用方。选中底色是组件 token
`--linnya-ui-nav-item-selected-bg`（不透明），Host 的导航高亮 `--color-bg-navigation-highlight` 引用它。规格见
[设计规范 9.6](./docs/design.md#96-列表行)，用法见[使用指南](./docs/usage-guide.md#导航列表)。

## 看板与详情栏

看板与详情栏是样式原语：组件库只给一组公开类名和外观，结构由调用方用这些类名搭，和 `DROPDOWN_SURFACE_CLASSES` 一样在模板里经常量引用，不手写类名字符串。

- 看板（`BOARD_CLASSES`）：按一个字段分列、每列等宽（列数写进 `BOARD_LANES_PROPERTY`），卡片与其他内容卡片同一外观（[设计规范 9.4](./docs/design.md#94-卡片与面板)）。分列、拖放、落点判断、卡片菜单和卡片里写什么都归调用方；拖动期间在 body 挂 `BOARD_BODY_DRAGGING_CLASS`，卡片列表的 `TransitionGroup` 用 `BOARD_CARD_TRANSITION`。列头图标只定尺寸，颜色代表什么（例如进度）由调用方在自己的类上写。拖动中给 root 加 `BOARD_CLASSES.dragging`；其余状态类由调用方按需挂上，一律经常量引用：`BOARD_CLASSES.canScrollLeft` / `canScrollRight`（root）、`dropTarget`（lane）、`source` / `menuOpen`（card），含义见 `features/board/definitions/board.ts` 的注释。
- 详情栏（`DETAIL_PANE_CLASSES`）：主从界面右侧一栏，左侧细线隔开、内容超出时自己纵向滚动。栏宽、与左侧内容的间距和窄窗口时收起属于页面布局，调用方在自己的类上写；调用方样式在组件库之后装载，同权重时以调用方为准。

没有做成组件：项目概览的看板拖放与写入规则属于业务，表格插件的看板视图也会有自己的分列与拖放规则；共享的是外观，不是交互流程。

## 筛选菜单

`FilterMenu` 是工具条上按一个字段筛选的按钮：未筛选时显示字段名和下拉箭头，筛选后变成中性浅底的“字段：值”标签，右侧带清除；菜单挂在 body，带选中对勾，长选项截断，`menuWidth` 定宽（默认 180px）。它只接收字段名、选项、选中值和组合好的文字，发出选中值与 `clear`；字段怎样变成筛选条件、哪一项代表“全部”由调用方决定，组件不读任何业务字段定义。`FilterConditionChip` 用同一外观展示只能清除的条件，例如保存的筛选里带来的字段条件。触发器与菜单的类名（`linnya-ui-filter-menu__trigger`、`linnya-ui-filter-menu__options`）是验收脚本找筛选的依据，改名时同步各验收场景。

## 数据表格

`DataGrid` 拥有可直接编辑的行列数据的通用外观与交互：表头（列标题）、第一列（行标题）与数据格都是输入框；
Enter / Shift+Enter 上下移动，上下键换行，左右键在光标到头时跨格，带 Cmd / Ctrl / Alt 的组合键留给宿主；
从表格软件粘贴的整块（制表符分隔，含引号转义）以 `paste` 事件交给调用方，单个值按普通文字粘贴。
组件是受控的，坐标约定 `row = -1` 为表头、`column = -1` 为第一列；增删行列、整块粘贴怎样扩展、
哪些格子有问题（`invalidCells`）都由调用方决定，组件不懂图表或任何业务语义。对齐与列宽规则见
[设计规范 9.5.1](./docs/design.md#951-数据表格)。

没有复用的现成实现：编辑器的表格块是 ProseMirror 节点（富文本格、合并单元格、坐标表头），离开编辑器无法运行，
也不适合录入数字；`InlineTextInput` 是“回车或失焦才提交”的就地改名框，会拦下键盘事件并常显描边，
不适合常驻的格子；项目概览与图表阅读里的数据表都是只读、写在各自页面里的表格。

## 文本搜索

自 3.36.0 起，短文本排序和高亮用 `matchSearchText`，多字段过滤用 `matchesSearchQuery`。二者忽略大小写，将全角 ASCII 和全角空格逐字折为半角。按空白分词，每个词都要命中，顺序不限。单词相关度从高到低依次为完全相同、开头、包含、拼音、可选的原文子序列。多词取最低档。仅当词是纯拉丁字母且原文含汉字时尝试拼音，支持全拼、首字母和两者混打，从某个汉字开头起算；多音字按词取读音（自 3.38.0）。读音表第一次需要时才加载。

`CustomSelect` 的 `searchable` 用显示文字与 `keywords` 联合筛选一级选项，保留菜单顺序和有结果的组。业务负责提供同义词，无需维护拼音表。跳字匹配默认关闭，适用于有标识缩写的短菜单。空查询、区间下标及输入示例见[使用指南](./docs/usage-guide.md#文本搜索)，公开类型见[搜索定义](./src/features/text-search/definitions/textSearch.ts)。

## 选择菜单与浮层

CustomSelect 统一拥有普通选择器、动作菜单、手动触发、Portal 定位、最多两级标准子菜单、行内数字输入和两种键盘所有权。`CustomSelectOption<Value>` 是唯一选项合同：组标题与分隔符不可选择；有 children 的父项默认只展开；确实需要父项同时可选时才使用 `allowDirectSelect`。动作菜单必须显式声明 `semanticRole="menu"`，编辑器持有焦点的场景通过组件公开的 `onKeyDown` 委托按键。带键盘高亮的菜单（`enableKeyboardNav`、`searchable`）里，只有鼠标真的移动才改高亮，规则见[设计规范的交互状态](./docs/design.md#8-交互状态)。选值列表（listbox）里子项选中时父项也标成选中，表示当前值在这个分支；动作菜单的父项只是子菜单入口，不随子项标选中，键盘焦点从第一项开始。

两级普通子菜单由组件限制在可用视口内并原生滚动；键盘展开在显示完成后进入子项，hover 不转移焦点。父菜单滚动或窗口 resize 时同步锚点，父项离开可见区域后关闭该子层。面板和颜色控件保持自己的内容尺寸与滚动所有权；manual 根菜单的定位仍归调用方。此实现修复不新增公开 API，也不改变 option 值或选择事件。
紧凑的 minimal 菜单（含根菜单与子菜单）按内容定宽，上限与普通子菜单一致（320px 且不超过可用宽度）；菜单只纵向滚动，超长标签省略、悬停给出全文，右侧快捷键始终完整显示。

普通 `class` / `style` 只控制组件根节点。业务 owner 若需要保持组件行为不变并调整指定节点，只能通过 `classNames` 映射注入自己的命名空间 class；支持 trigger、selectedValue、arrowIcon、options、optionsHeader、submenu、nestedSubmenu、option、optionLabel、optionIcon、optionShortcut 和 optionArrow。`.select-*`、`.option-*`、`.custom-select__*` 都是包内实现，不是 CSS API。单个选项确有独立业务语义时，可使用 option 的 `className`、`labelClassName`、`iconClassName` 或 `shortcutClassName`。

`BaseDropdown` 只管理开关、点击外部关闭、Escape 和焦点归还，不接管业务面板内容。外部点击与 `CustomSelect`、`TextPopover` 共用同一条规则：只认浮层出现之后才开始的按压（`pointerdown` 或 `keydown`），打开它的那次点击、回车或空格冒泡到 document 时不会把它关掉，不靠延迟挂监听；因此挂载后没有任何按压、由代码直接调用的 `element.click()` 不会关闭浮层。公开 `DropdownActions` 提供 open、close 和 closeAndFocus；Apply 或局部 Escape 需要显式归还焦点时调用 closeAndFocus，外部点击关闭不抢焦点。Teleport 内容必须通过 `externalContentRef` 告知组件。独立业务面板需要复用标准浮层外观时，使用 `DROPDOWN_SURFACE_CLASSES` 提供的公开 surface 类，禁止借用 CustomSelect 内部面板类。

`DropdownPanel`（自 2.5.0）为自定义表单面板提供受控 show、进退场动效和标准下拉表面，Editor 与 Slides 共同消费。它不伪装成选项列表，不管理业务草稿，也不决定位置：class/style/aria/data 与事件映射到真实面板，公开 element 供实际测量。业务只定制根节点外围位置与宽高，外沿用 `inset` 选 `list` 或 `content`，不覆盖内部 selector。需要开关／外部点击／Escape 时组合 BaseDropdown；内容只需普通文本时使用 TextPopover。

DropdownPanel 与 CustomSelect 主菜单复用同一个 `DropdownTransition`（自 3.26.0 公开导出）：入场从浮层（或其定位容器）上 `--linnya-popup-origin` 指的角缩放出来、按 `--linnya-popup-enter` 位移，这两个变量由 `useAnchoredPosition` 按翻转后的实际落点写入；自己用 CSS 摆位置的 `DropdownPanel` 按 `direction` 从边的中点展开。退出面板立即 inert，动画结束移除；快速重开取消旧退出并恢复交互。prefers-reduced-motion 下取消过渡。

自己管开关、外层是定位容器、里面是 `CustomSelect` 手动模式菜单的两层结构（块菜单、代码块语言菜单这类），外层用 `<DropdownTransition leave-only>` 包住：里面的菜单表面挂载时自己播入场，外层再播一次会叠成两层缩放；外层被 `v-if` 拿掉时里面来不及播退场，所以退场交给外层。外层定位用 `useAnchoredPosition`，入场方向变量随定位样式继承到里面的菜单表面。不要给菜单另写 `<Transition>`，`linnya-reuse/no-custom-menu-transition` 会拦下。局部表单的 Escape 可先停止冒泡取消草稿，再由外层关闭面板；这是非模态面板，不添加 focus trap 或菜单方向键规则。

`TextPopover` 提供 click/hover 两种触发方式与 auto/top/bottom/left/right 定位。`content` 保留现有 HTML 渲染合同，只允许传入应用自身生成的可信内容；外部或用户输入应通过 content 插槽按普通文本渲染。

### 浮层里的内容

自 3.49.0 起，浮层的外沿、行、小标题和底部操作由本包提供，调用方不写行高、内边距和圆角。`CustomSelect` 的菜单读同一组 `--popover-*` 变量，所以自绘列表与标准菜单长得一样。

**外沿。** 列表 4px，内容 12px：

| 浮层 | 列表 | 内容 |
| --- | --- | --- |
| `DropdownPanel` | `inset="list"` | `inset="content"` |
| `ToolbarMenuButton` 的 `#panel` | `panel-inset="list"` | `panel-inset="content"` |
| 自己套 `DROPDOWN_SURFACE_CLASSES` 的节点 | 只用 `root` | `root` + `content` |

`DROPDOWN_SURFACE_CLASSES.panel` 表示不留外沿，只给自带内边距的内容用。内容放进不留外沿的位置（`CustomSelect` 的 `color-picker` 插槽），或要按带外沿的框定位二级面板时，把 `POPOVER_INSET_CLASSES` 挂在内容自己的根节点上，这时外面不再给一次。

**组件。**

| 组件 | 说明 |
| --- | --- |
| `PopoverList` | 行的容器，行距 2px，自己纵向滚动；`as` 选 `div` / `ul` / `ol`，`element` 供滚动到某一行 |
| `PopoverRow` | 一行。`label`、`description` 传文字，或用 `leading`、`label`、`description`、`trailing` 插槽；默认插槽替换整段文字。`role`、`aria-*`、`data-*` 落在行的根节点上 |
| `PopoverText` | `kind`：`title` 面板标题、`label` 分组小标题、`note` 说明、`empty` 空状态 |
| `PopoverSeparator` | 分组之间的细线 |
| `PopoverFooter` | 最底下的可点行或一排无底色按钮；`align` 与 `divided` |

- 行有三种形态：默认是按钮；`as="div"`、`"li"` 或 `"label"` 是普通容器，里面自己放控件；`split` 用于行尾带按钮的行，名称是真正的按钮、点击范围铺满整行，发 `activate`，行尾按钮不受影响。
- `highlighted` 只在有键盘高亮时传布尔值，这时鼠标悬停不再另画底色，高亮由调用方在 `mousemove` 里更新；不传就是普通的悬停。
- `PopoverFooter` 放在浮层最底部。内容浮层里它会向外伸出 8px，悬停底色离边 4px，文字仍与上面对齐；下面还要接别的内容时，间距要把这 8px 让出来。

### 几选一的选项

`OptionGroup`（自 3.49.0）从两到五个短选项里选一个，选中即生效；读屏语义是单选组，Tab 只停一次，方向键移动并选中，跳过禁用项。

- `options` 是 `{ value, label, icon?, disabled? }`，值的类型从 `modelValue` 推出，不用在回调里再判断。
- `label` 必填，是整组的读屏名称；`iconOnly` 只显示图标，`label` 改作提示。
- `stretch` 占满一行，各格等宽；放在表单列里时宽度随输入框。
- 切换的是另一页内容时用 `SegmentedTabs`，区分方法见[设计规范](./docs/design.md)“页签和选项控件不混用”。

## 锚定浮层定位

`useAnchoredPosition({ anchor, floating, open, placement })`（自 3.15.0）是菜单、下拉、Popover、编辑面板等“贴着某个东西弹出”的浮层的唯一定位入口。调用方只给锚点、浮层根元素和开关，把返回的 `style` 绑到浮层根元素，再合并自己的层级（`zIndex`）与宽度；`side` 是实际落下的一侧。`style` 里除了坐标还带入场动效的两个变量（自 3.26.0，`anchoredMotionStyle(side, align)` 算出）：`--linnya-popup-origin` 是贴着锚点那条边上按对齐方式的那个角（与 Radix Popper 的 transform-origin 同一规则），`--linnya-popup-enter` 是从锚点方向进来的起始位移；共享的下拉过渡只读这两个变量，所以翻转之后方向自动跟着变。按钮式菜单离按钮 8px（`gap` 默认值），带边框的表单选择框离触发器 4px。锚点可以是元素，也可以是只有视口矩形的虚拟锚点：右键菜单用 `createPointAnchor(clientX, clientY)`，画布等自有坐标系换算成视口矩形后传 `{ getBoundingClientRect }`。

规则由 [Floating UI](https://floating-ui.com/) 统一执行：量浮层用布局尺寸（入场缩放不影响打开当帧的位置）；放不下翻到对侧，`flip: false` 时锁定一侧；左右收进视口，上下都放不下时整体推回视口；`matchAnchorWidth` 与锚点同宽，`fitViewportHeight` 把高度限制在所在一侧的可用空间。打开期间跟随祖先滚动、窗口缩放与尺寸变化；关闭后停在最后位置让退场动画原地结束，再次打开从头计算。位置在浏览器绘制前写上，初始样式不隐藏浮层，打开后立即聚焦的调用方不受影响；需要在打开后读最终位置时 `await update()`。

不适用：悬浮提示走 `HoverTooltip` / `useHoverTooltipService`；子菜单由 `CustomSelect` 自己摆放；带箭头的引用卡片和 ProseMirror NodeView 里按帧跟随的文档引用预览直接使用 Floating UI，前者要箭头坐标，后者不在 Vue 组件里。新代码不要再手写“放在按钮下方、放不下翻上去、左右收进视口”。几何行为由 `pnpm run test:browser` 在真实 Chromium 里验证（jsdom 没有布局）。

## 消费端复用检查与例外

Host（`apps/renderer/**`）与官方插件（`packages/plugins/*/src/renderer/**`，不含测试与已退役目录）由静态门禁保护共享组件的唯一入口，完整家族映射见 [使用指南：组件家族与防绕行对照表](./docs/usage-guide.md#组件家族与防绕行对照表)：

- **八类阻断 ESLint 规则**（定义于 `scripts/eslint/linnyaReusePlugin.mjs`，每条拥有独立 rule id；前两条的“导入”包括静态导入、type-only 导入、再导出、动态 `import()` 和 `require()`）：
  1. `linnya-reuse/no-tippy-import`：禁止导入 `tippy.js`，改用 `useAnchoredPosition`（编辑器与对话输入框里随光标弹出的建议菜单复用 [`SuggestionPopup`](../../apps/renderer/shared/suggestion-popup/README.md) 组合 `CustomSelect`；存量 0）。
  2. `linnya-reuse/no-floating-ui-import`：禁止在本包之外导入 `@floating-ui/*`，改用 `useAnchoredPosition`（坐标虚拟锚点配合 `createPointAnchor`）。仅两处真实非覆盖场景在 `eslint.config.js` 显式豁免：带箭头的对话引用卡片 `ConversationCitationPopover.vue`（需 Floating UI `arrow` 几何）与 ProseMirror NodeView 文档引用预览 `positionDocumentReferencePreview.ts`（不在 Vue 组件 setup 生命周期内，且需按帧消费 `size` 可用宽高）。
  3. `linnya-reuse/no-script-menu-roles`：禁止脚本通过 `setAttribute('role', ...)` 或 `.role = ...` 手写 `listbox`、`option`、`menu`、`menuitem`，改用 `CustomSelect` 或 `DropdownPanel`（存量 0）。
  4. `linnya-reuse/no-compute-anchored-position`：禁止在本包之外导入或调用底层 `computeAnchoredPosition`，统一使用 `useAnchoredPosition`（存量 0）。
  5. `linnya-reuse/no-native-select`：禁止在 Vue `<template>` 中使用原生 `<select>`，改用 `CustomSelect`（存量 0）。
  6. `linnya-reuse/no-toolbar-menu-chevron`：禁止在 `ToolbarButton` / `ToolbarColorButton` 里写静态 `direction="down"` 的 `ChevronIcon` 拼下拉，改用 `ToolbarMenuButton`。左右箭头（上一个 / 下一个）、按展开状态切换方向的折叠开关，以及带输入框的组合框的展开按钮（按钮标 `aria-haspopup="listbox"`，如 Slides 字号）不受影响。编辑器与 Slides 的工具条已全部换用 `ToolbarMenuButton`；剩下 `EditorCommandBar` 的“收起命令条”按钮 1 处（向下箭头表示收到底部，规则分不出来）留在 `eslint-suppressions.json`。
  7. `linnya-reuse/no-custom-menu-transition`：禁止给菜单和下拉面板自己写 `<Transition>`（里面有 `CustomSelect`、`DropdownPanel`、`role="menu"`/`listbox` 或 `DROPDOWN_SURFACE_CLASSES`），改用 `ToolbarMenuButton` 或 `DropdownTransition`（存量 0）。
  8. `linnya-reuse/no-manual-popup-position`（脚本）与 `linnya-reuse/no-manual-popup-position-in-template`（模板）：禁止手写 `position: fixed` 的样式对象或 `style.position = 'fixed'` 摆放浮层，改用 `useAnchoredPosition`。与第 2 条同一组豁免（存量 0）。
- **命令条表面不复制**：Stylelint 的 `declaration-property-value-disallowed-list`（error）禁止 Host 与插件样式引用 `--shadow-command-bar`。工具条用 `CommandBar` + `ToolbarGroup`，叠在条上的面板用 `--shadow-floating-panel`。规则配置与唯一的按文件豁免（Markdown 命令条收起胶囊，与命令条之间有变形动画）写在仓库根的 `stylelint.config.cjs`。
- **插件样式覆盖**：`pnpm run lint:style` 的 Stylelint 检查同时覆盖 `apps/renderer/**/*.{css,vue}` 与 `packages/plugins/*/src/renderer/**/*.{css,vue}`，与 `guard:renderer-style-scale` 保持同一插件范围。
- **只读候选清单诊断**：原生 `button` / `input`（排除 `type="file"` 与 `type="hidden"`） / `textarea`、静态 ARIA 角色、`Teleport`、视口尺寸读取、全局按键/指针监听、内联 `<svg>` 与新增 `@keyframes` 通过只读命令 `pnpm run diagnostic:reuse-candidates <baseRev> <headRev>` 统计全仓及新增 `.vue` 成对采用度与改动文件净增候选，不在补齐无视觉可交互热区出口前粗暴阻断合法原生用法。

## 边界

包根和 UI feature 允许依赖 Vue public API、DOM/browser API、包内稳定切片和经审核的 browser-safe UI 依赖。
Vue 是 peer dependency，Host 与插件必须共享同一实例。`/font-stack` 是刻意更窄的 worker-safe 叶子，只能依赖显式输入与
包内纯类型/纯函数；禁止引入 Vue、DOM、CSS、Electron、Node、Host 状态或 package 根桶。

禁止依赖 Host app/domain/store、Electron/Node、`src/plugin-sdk`、`@plugin/renderer/*`、插件私有包或业务网络/持久化/权限流程。CSS 不得依赖 Host reset、业务主题文件或插件样式。

目录按 UI 能力组织；feature 内按需使用 `definitions/`、`functions/`、`ui/`、`styles/`。禁止把包根演变成新的 `components` 杂物间。

## Theme 与 token

内置主题为 `light`、`dark`、`moon-blue`，统一由 `documentElement[data-linnya-ui-theme]` 激活。Host 负责读取和持久化用户选择，只能通过 `/theme` 的类型与常量装配 DOM；组件和插件不得读取 Host theme store，也不得按主题 ID 写视觉分支。

`tokens.css` 拥有 foundation、通用 semantic、functional、geometry、typography 和跨 owner 稳定复用的 component token。App layout、Conversation、Editor 等业务 token 留在各自 owner，并在 package 样式之后装载。公开 token 的删除、重命名、语义变化或主题集合缺失都按 breaking change 处理。

自 2.6.0 起，刻度类 token 分为四组：控件高度 `--control-height-sm/md/lg`（28/32/36）；角色字阶 `--font-size-<role>` / `--line-height-<role>` 与三档 `--font-weight-*`；4px 网格间距 `--space-*`；动效 `--duration-*` 与 `--ease-*`。圆角扩展到 `--radius-xl`、`--radius-2xl`，焦点环由 `--focus-ring-width`、`--focus-ring-offset` 与主题 token `--color-focus-ring` 组成，功能色新增文字专用的 `--color-*-text`，强调色新增承载反色文字的实底 `--color-accent-solid` / `--color-accent-solid-hover`，并新增随主题反转的 `--color-bg-inverse` / `--color-bg-inverse-hover` / `--color-text-inverse`。`--spacing-*` 与 `--transition-*` 仅作为 2.x 已发布插件的兼容别名保留，仓内不再新增使用，下一个 major 删除。各 token 的选择规则见[设计规范](./docs/design.md)。

`prefers-reduced-motion: reduce` 下四个 `--duration-*` 会被置为接近 0，经由时长 token 的过渡与动画自动立即完成；直接写在关键帧里的循环动画仍须各自声明 reduced-motion 规则。

## Scroll

`/scroll` 保留既有 DOM 作为真实 viewport，统一 OverlayScrollbars 生命周期、默认 preset、按帧合并更新与结构动画期间的 metrics 协调。业务层继续拥有吸底、虚拟列表、画布等规则，只把 DOM bindings 和局部 options 交给 package capability。接入说明见 [`src/scroll/README.md`](./src/scroll/README.md)。

## 样式装载

Host 只加载一次 `/styles.css`，插件不得导入 package CSS，也不得覆盖 package 保留 token 或内部 selector。

包内样式放进 CSS 层 `linnya-ui`，胜负由层决定，不靠装载顺序：

- `linnya-ui.base`：全部普通组件（有序清单 [`src/styles/package.css`](./src/styles/package.css)）；
- `linnya-ui.composites`：在别的包内组件之上加外观、要压过它们同权重规则的组合类样式（[`src/styles/composites.css`](./src/styles/composites.css)，目前是 FilterMenu 与 RecurrenceFields），总是胜过 `base`；
- 没有放进层的样式（Host 的业务样式、插件样式）总是胜过所有分层样式，与谁先装载、特异性高低无关。此前包的 CSS 先于 Host 装载、同权重靠先后取胜，调整一行 import 就会悄悄变样；
- Host 在 [`app/styles/index.css`](../../apps/renderer/app/styles/index.css) 最前面声明 `@layer linnya-reset, linnya-ui;`，它的浏览器默认值重置（reset）放进更低的 `linnya-reset` 层。Host 新写的业务样式不要放进这两层。没有声明的独立页面里，`linnya-ui` 就是唯一的层；
- 不分层的例外：第三方 OverlayScrollbars 的基础样式和本包的覆盖式滚动条主题（`src/styles/scroll/OverlayScrollViewport.css`）。它的结构规则按设计要压过业务给视口元素写的类（特异性 0,2,0 对 0,1,0），放进层里会被 Host 的类压掉；它们仍先于 Host 装载，与 Host 的胜负继续由特异性与先后决定；
- 单独引用的 `/tokens.css` 不分层，供没有 Host 样式的隐藏页面使用；
- 层内文件之间的先后仍有意义：`base` 里同特异性的规则靠后装载的取胜，调整 `package.css` 的顺序前先确认没有这类依赖。需要“总是压过别的组件”的规则放进 `composites`，不要靠排在后面。

后果：写在 Host 或插件里、特异性比包内规则低的同属性声明，现在也会生效（此前被包内更高特异性的规则压住）。改包内样式或给包内组件传 class 前，先确认没有这类“一直输着”的声明被意外放出来。

## 独立门禁

运行 `pnpm --dir packages/renderer-ui run gate`。该命令独立执行 Vue/TypeScript 检查、ActionButtons/font-stack/selection/theme/scroll/localization/Tooltip/Notification 行为测试、CSS token/theme/资产闭包审计，并把真实 tarball 解包后交给一个最小 Vite/Vue consumer 构建。consumer 会真实导入并渲染 ActionButtons、ColorPickerPanel、DraggablePanel、HoverTooltip、NotificationBar 与 `/icons` 图标，并调用 `/font-stack`、锚定浮层定位（经 `@floating-ui/dom` 运行依赖）、颜色/面板/Tooltip 定位纯函数和 `/localization` fallback；发布内容、显式 exports、runtime dependency、Vue SFC、CSS side-effect 与固定 `tokens.css`/`styles.css` 身份因此不依赖 Host 源码碰巧存在。

菜单尺寸、滚动或焦点时序改动另运行 `pnpm --dir packages/renderer-ui run test:browser`：使用本仓 Electron/Chromium 与独立临时 profile、Vite 页面和端口验证原生按键／滚轮、170/171 项、两级、manual/Teleport、三主题及自定义内容，不连接 Desktop Backend。完整 Workspace 转移、Editor 与插件页面仍按消费者验收，不能以此 harness 代替。


浮层的数值范围复用 `@linnya/foundation`。拼音读音由浏览器可用的 `pinyin-pro`（MIT）按词给出，匹配规则在本包内实现；读音表随 Host 打包为单独的按需加载块，不进首屏。独立 consumer 从 tarball 引用搜索函数，验证运行依赖能从包自身解析。
