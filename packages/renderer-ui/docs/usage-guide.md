# Renderer UI 使用指南

本文记录 `@linnya/renderer-ui` 的消费约定和常见用法。基础组件、平台图标、本地化合同、
theme/token/scroll 均由 package 唯一拥有；Editor 选区业务和 Citation 表单等
业务 UI 已归还各自 app/domain/feature，不属于本包。

## 使用原则

- 优先复用 `@linnya/renderer-ui`，不要在业务页面里重写 input、select、tag、modal、switch、滚动条等基础控件。
- 组件只承接通用交互和视觉，不写业务规则。业务校验、权限、保存流程放在对应 domain / feature。
- package 组件样式由对应 Renderer UI feature 自己拥有；业务组件样式跟随其 app/domain/feature owner。组件不写 scoped style。
- 平台通用图标从 `@linnya/renderer-ui/icons` 引入；插件语义图标留在插件 owner，不在按钮里手写零散 SVG。
- 改样式前后按[设计规范第 15 节“细节清单”](./design.md#15-细节清单)自查：间距、行高、字号的改动先量尺寸再动手；带边框控件的奇数内边距不要直接吸附；胶囊用 `--radius-full`；浮层 z-index 只用层级 token。
- 插件 renderer 直接依赖 `@linnya/renderer-ui`；仍需要 Host 业务能力时使用按能力命名的窄 facade（例如 `subrunToolUi`），禁止通过通用 UI barrel 或 deep import Host 内部路径。

### 排序与布局图标

`ArrowSortIcon` 的 `direction` 默认是 `both`。已按该列排序时，调用方按当前顺序传 `up` 或 `down`。`GridIcon` 表示网格排布，`GroupListIcon` 表示分组列表，`LineSpacingIcon` 表示行距。这些图标继承 `currentColor`，纯图标按钮的操作名称由按钮的 `label` 提供。

### Linnya 品牌图标

`LinnyaIcon` 从 `/icons` 入口消费。默认 `compact` 稿适用于小尺寸；32px 及以上使用
`variant="display"`。颜色跟随 `currentColor`，包样式提供默认品牌色，调用方可在图标根节点的 class
上设置颜色。图标自身没有背景或交互；初始对话页只显示图形，外围布局由页面 owner 负责。

## 字体栈纯规则

主 Renderer、插件预览和 hidden renderer worker 需要生成一致的 CSS 字体候选栈时，直接使用纯叶子入口：

```ts
import { resolveBrowserFontStack } from '@linnya/renderer-ui/font-stack';

const font = resolveBrowserFontStack('Calibri Light', text);
canvasContext.font = `24px ${font.resolvedFamily}`;
```

该入口只根据显式字体名和示例文本生成确定性候选，不探测本机字体，也不依赖 Vue、DOM、CSS 或 Host runtime。
需要检查本机字体可用性时，由宿主在同一 `fallbackFamilies` 之上做环境适配；插件和 worker 不得复制 Office/CJK
候选表。组件、图标等入口继续由 Host external 提供，只有 catalog 明确标记为纯叶子的入口才允许直接 bundle。

## 常用组件速查

| 场景 | 组件 | 说明 |
|---|---|---|
| 单个按钮 | `@linnya/renderer-ui` 的 `BaseButton` | 页面入口、工具栏、表单内的任意按钮；用 variant 表达层级，size 与同行输入框对齐。 |
| 纯图标按钮 | `@linnya/renderer-ui` 的 `IconButton` | 关闭、更多、刷新、复制、行内删除等没有文字的操作；`label` 必填，size 决定外框与图标尺寸。 |
| 行内文字按钮 | `@linnya/renderer-ui` 的 `LinkButton` | 一段文字本身就是操作入口（文件名、返回上级、清理、展开全部、外链等）；无边距无底色、字体随外层，支持截断与行首/行尾图标。 |
| 加载占位 | `@linnya/renderer-ui` 的 `SkeletonRows`、`Skeleton`、`SkeletonBlock` | 结构已知的列表、卡片、消息加载时的骨架；延迟出现、自带读屏状态，形状与真实布局一致。 |
| 主/次操作按钮组 | `@linnya/renderer-ui` 的 `ActionButtons` | 弹窗、表单、卡片底部的确认/取消按钮；主操作支持 default、danger、accent 三种严格视觉语义和胶囊形态。 |
| 单行输入 | `@linnya/renderer-ui` 的 `CustomTextInput` | 标准文本输入；支持两档尺寸、无边框模式、提交式更新和使用共享图标的可清除搜索。 |
| 就地编辑 | `@linnya/renderer-ui` 的 `InlineTextInput` | 重命名、连线标签等临时打开、在原位置改一段短文本的框；回车或失焦提交、Esc 取消，组字中不误提交。 |
| 密文输入 | `@linnya/renderer-ui` 的 `SecretInput` | API Key、访问令牌和密码输入；统一显隐按钮、禁用状态及整组 hover/focus 边框。 |
| 多行输入 | `@linnya/renderer-ui` 的 `CustomTextarea` | 标准多行输入；支持 `bordered=false` 无边框模式、自动增高、起始高度和最大高度滚动。 |
| 下拉选择/动作菜单 | `@linnya/renderer-ui` 的 `CustomSelect` | 标准选择器、动作菜单、Portal 和二级子菜单；通过公开 option 合同与 `classNames` 扩展，不覆盖组件内部 selector。 |
| 自定义下拉容器 | `@linnya/renderer-ui` 的 `BaseDropdown` | 需要统一点击外部关闭行为、但内容不是标准选项列表时使用；标准浮层外观使用 `DROPDOWN_SURFACE_CLASSES`。 |
| 文本浮层 | `@linnya/renderer-ui` 的 `TextPopover` | click/hover 触发的轻量文本或可信 HTML 内容；用户输入必须走插槽按普通文本渲染。 |
| 数字输入 | `@linnya/renderer-ui` 的 `CustomNumberInput` | 带步进按钮的数字输入；业务需要调整原生 input 时传入自己的 `inputClass`。 |
| 有界数值滑块 | `@linnya/renderer-ui` 的 `CustomSlider` | 受控 number；默认/紧凑密度，原生键盘和拖动；业务只提供范围、标签和值。 |
| 复选/单选 | `@linnya/renderer-ui` 的 `CustomCheckbox`、`CustomRadio` | 表单布尔、多选、单选控件；内部节点定制使用公开 `classNames`。 |
| 开关 | `@linnya/renderer-ui` 的 `Switch` | 二元受控开关，发出请求后继续显示 `modelValue`，由业务层确认是否切换。 |
| 页签 | `@linnya/renderer-ui` 的 `SegmentedTabs` | 整页页签用 `size="page"`。只用来切换下面显示哪一页内容或哪一份清单。选设置、换显示方式不用它，用 `OptionGroup`；区分方法见[设计规范](./design.md#7-动效)“页签和选项控件不混用”。 |
| 几选一的选项 | `@linnya/renderer-ui` 的 `OptionGroup` | 从两到五个短选项里选一个设置或一种显示方式，当场生效；`iconOnly` 只显示图标，`stretch` 占满一行。选项更多或文字较长时用 `CustomSelect`，需要逐项说明时用 `CustomRadio`。 |
| 浮层里的行与小标题 | `@linnya/renderer-ui` 的 `PopoverList`、`PopoverRow`、`PopoverText`、`PopoverSeparator`、`PopoverFooter` | `DropdownPanel` 等浮层里自己排内容时用；行高、内边距、圆角、悬停和选中与 `CustomSelect` 的菜单一致。外沿用浮层的 `inset` 选。 |
| 导航列表 | `@linnya/renderer-ui` 的 `NavList`、`NavListItem` | 侧栏入口、设置窗左侧导航、主从界面左侧的条目列表；行是原生按钮，按钮 / 页签 / 选项语义由调用方用 `role` 与 `aria-*` 表达；`icon`、`trailing` 插槽放图标与行尾数量。 |
| 名称旁的状态标签 | `@linnya/renderer-ui` 的 `StatusBadge` | 标出“实验性”这类状态，只传 `label`，不可点。 |
| 标签/实体 chip | `@linnya/renderer-ui` 的 `TagChip` | 支持图标、关闭按钮、可选颜色和明确节点的 `classNames`。 |
| 模态框 | `@linnya/renderer-ui` 的 `Modal` | 标准居中弹窗，支持明确的滚动职责、固定 footer、尺寸和关闭行为配置。按某个值挂载的弹窗用 `useModalPresence`（见“模态框的显示与卸载”）。 |
| 数据表格 | `@linnya/renderer-ui` 的 `DataGrid` | 可直接编辑的行列数据（图表数据、简单数值表）：表头与第一列可编辑，键盘移动，整块粘贴；受控，增删与粘贴以事件交给调用方。 |
| 确认/提醒对话框 | `@linnya/renderer-ui` 的 `AlertDialog` | 基于 `Modal` 和 `ActionButtons` 的通用确认框。 |
| 图片预览 | `@linnya/renderer-ui` 的 `ImagePreviewModal` | 全屏图片预览；业务占位内容走 slot，节点样式扩展走 `classNames`；传入 `sourceElement`（用 `useImagePreviewSource()` 在点击处记录缩略图）时从缩略图展开。 |
| 可拖拽面板 | `@linnya/renderer-ui` 的 `DraggablePanel` | 编辑器/画布内浮层，支持拖拽和可选 resize。分栏时用 `getContainer` 指定当前实例的边界，业务内部节点样式通过 `classNames` 扩展。 |
| 悬浮提示 | `@linnya/renderer-ui` 的 `HoverTooltip` | 简短说明，不用于承载复杂交互；插件直接依赖 package，不接触 Electron adapter。 |
| 全局通知与复制反馈 | 宿主 `useNotificationStore`、插件 `showWorkspaceNotification`、按钮 `useCopyFeedback` | `NotificationBar` 由宿主全局通知区渲染，复制按钮就地反馈两秒。 |
| 页块标题 | `@linnya/renderer-ui` 的 `PageSectionHeader` | 页面或面板分区标题。内容密集、经常打开的整页用 `size="compact"`，两档的取舍见 [README](../README.md#整页页头)。`icon`、`tabs` 和 `actions` 插槽分别放标题图标、页签与页头操作。 |
| 回到底部按钮 | `@linnya/renderer-ui` 的 `ScrollToBottomButton` | 长滚动内容的吸底辅助按钮。 |
| 字数统计 | `@linnya/renderer-ui` 的 `CharacterCount` | 表单输入限制提示。 |
| 工具条筛选 | `@linnya/renderer-ui` 的 `FilterMenu`、`FilterConditionChip` | 按一个字段在选项里选一项的筛选按钮，筛选后变成带清除的标签；只能清除的条件用 `FilterConditionChip`。字段与条件的含义归调用方。 |
| 日期/时间 | `@linnya/renderer-ui` 的 `SimpleDatePicker`、`TimePicker`、`MonthCalendar` | 图标打开的日期面板、可直接输入的时间框、平铺在界面里的月历（选日或只标日期）；日期触发器业务样式通过 `classNames.trigger` 扩展。 |
| 看板与详情栏外观 | `@linnya/renderer-ui` 的 `BOARD_CLASSES`、`DETAIL_PANE_CLASSES` | 分列看板（纸卡片、拖放落点、浮动卡片）与主从界面右侧详情栏的样式原语；结构、拖放和栏宽由调用方负责。 |
| 周期编辑 | `@linnya/renderer-ui` 的 `RecurrenceFields` | 重复方式、钟点、间隔、星期、几号与自定义写法的编辑行；受控草稿，转换与校验归调用方。 |
| 颜色选择 | `@linnya/renderer-ui` 的 `ColorSwatchGrid`、`ColorPickerPanel`、`ColorEditor` | 一组色块、背景与文字两组色板、自定义颜色面板；颜色与名称由业务 owner 提供，用法见 README“颜色选择”。 |

## 组件家族与防绕行对照表

下表按 `@linnya/renderer-ui` 公开入口与组件画廊目录汇总全部公开组件家族、常见绕行写法、合法原生边界与静态检查方式（供开发前检索及候选清单对照）：

| 组件家族 | 公开入口 | 可识别的绕行写法 | 合法原生或业务自管用法 | 检查与门禁 |
|---|---|---|---|---|
| 按钮与动作组 | `BaseButton`、`IconButton`（配合 `resolveIconButtonElement`）、`LinkButton`、`ActionButtons`、`ScrollToBottomButton` | 在普通操作按钮、纯图标按钮、行内文字按钮或弹窗确认组上手写 `<button>` 并自配 hover/圆角/下划线/禁用样式 | 表头整格、行号、页签、缩略图、下拉选项行、可拖动排序行、整块覆盖引导层、正文/画布上的浮胶囊（见“什么时候可以直接用原生 `<button>`”） | 候选清单统计全仓及新增 `.vue` 的原生 `<button>` 与共享按钮成对计数及净增 |
| 工具条与紧凑控件 | `CommandBar`、`FloatingToolbar`、`ToolbarGroup`、`ToolbarButton`、`ToolbarColorButton`、`ToolbarColorSymbol`、`ToolbarMenuButton`、`containsWithControlledPopups` | 手写浮动格式条外壳、自绘组间 `1×16px` 分隔线或重复拼字色/背景色条按钮；在 `ToolbarButton` 里放向下箭头再自己 Teleport 一个 `CustomSelect` 拼下拉 | 编辑器选区保护（`mousedown` 策略）、画布坐标系锚点换算与业务命令分发归各自业务 owner | 组件边界门禁与样式刻度棘轮（`--shadow-command-bar`、间距与颜色 token） |
| 单行与多行文本输入 | `CustomTextInput`、`InlineTextInput`、`SecretInput`、`CustomTextarea`、`CharacterCount`（辅助增高 `applyTextareaAutoResize`） | 手写文本 `<input>`、密码显隐框、就地重命名框或带边框 `<textarea>` 及监听高度计算 | `<input type="file">` 文件选择、`<input type="hidden">` 隐藏表单域、编辑器或特殊排版容器内确需裸 `<textarea>`（须复用 `applyTextareaAutoResize`） | 候选清单排除 `file`/`hidden` 后统计原生 `<input>` 与 `<textarea>` 净增及成对计数 |
| 数值与布尔选择控件 | `CustomNumberInput`、`CustomSlider`、`CustomCheckbox`、`CustomRadio`、`Switch` | 手写数值步进框、`type="range"` 滑块轨道进度或用 `div` + `role="checkbox\|radio\|switch"` 拼开关 | 画布/图表内部连续拖拽手势（非表单受控数值）归各自交互内核 | 候选清单统计静态 `role="switch\|checkbox\|radio"` 与原生输入净增 |
| 下拉菜单、列表与面板容器 | `CustomSelect`、`BaseDropdown`、`DropdownPanel`、`DropdownTransition`、`TextPopover`、`DROPDOWN_SURFACE_CLASSES`、`PopoverList`、`PopoverRow`、`PopoverText`、`PopoverSeparator`、`PopoverFooter`、`POPOVER_INSET_CLASSES`；编辑器与对话输入框的光标建议菜单配合 [`SuggestionPopup`](../../../apps/renderer/shared/suggestion-popup/README.md) | 模板里写原生 `<select>`；脚本里用 `document.createElement` + `setAttribute('role', 'listbox'\|'option'\|'menu'\|'menuitem')` 或 `.role = ...` 手写菜单；外壳重复叠加入场 `@keyframes`；给菜单另写 `<Transition>` 与 `transform-origin` | 非列表复杂业务表单放在 `BaseDropdown` + `DropdownPanel` 插槽内；ProseMirror 文档节点本体使用 `role="link"` 等非菜单语义 | **阻断**：`linnya-reuse/no-native-select`、`linnya-reuse/no-script-menu-roles`、`linnya-reuse/no-custom-menu-transition`；候选清单跟踪静态 `role="menu\|listbox\|option\|menuitem"` 与新增 `@keyframes` |
| 锚定浮层定位 | `useAnchoredPosition`、`createPointAnchor`、`anchoredMotionStyle` | 界面或插件导入 `tippy.js`、在组件库外导入 `@floating-ui/*`、直接调用底层 `computeAnchoredPosition`，用 `window.innerHeight` / `innerWidth` 手写翻转与收边，或量完按钮矩形自己拼 `position: fixed` 的坐标 | 仅两处例外允许直接用 `@floating-ui/dom`：带箭头的引用卡片（`ConversationCitationPopover.vue`，需 `arrow` 坐标）与 ProseMirror NodeView 文档引用预览（`positionDocumentReferencePreview.ts`，非 Vue setup 且需按帧读取 `size` 可用宽高） | **阻断**：`linnya-reuse/no-tippy-import`、`linnya-reuse/no-floating-ui-import`、`linnya-reuse/no-compute-anchored-position`、`linnya-reuse/no-manual-popup-position`（含模板版）；候选清单跟踪视口尺寸读取 |
| 可编辑数据表格 | `DataGrid`（配合纯函数 `parseTabularText`） | 用 `<table>` 加逐格 `<input>` 手写可编辑表格，自行处理方向键与 Enter 跨格、解析从表格软件粘贴的制表符文本 | 只读数据表（项目概览、图表阅读里的表格）；编辑器表格块是 ProseMirror 节点，归编辑器 owner | 候选清单统计原生 `<input>` 净增；无专门阻断规则 |
| 模态弹窗、确认框、面板与浮层栈 | `Modal`、`AlertDialog`、`ImagePreviewModal`（配合 `useImagePreviewSource`）、`DraggablePanel`、`useModalOverlay`、`useEscapeLayer`、`isModalOverlayOpen`、`rendererUiOverlayLayer` | 业务手写全屏遮罩、`Teleport` 到 `body` 后自管 `z-index`、自行监听 `document` 的 Escape / Tab 循环或 `@click.self` 关窗 | 保留自有全屏布局的设置窗通过 `useModalOverlay` 接入同一浮层栈；业务组件接收 `:title` prop（如 `<Modal title="...">`、`<AlertDialog :title="...">`）与 `<iframe title="...">` 属于合法标题属性 | 样式刻度棘轮限制裸大数 `z-index`；候选清单跟踪 `<Teleport>`、`role="dialog\|alertdialog"` 与全局按键/指针监听 |
| 代码运行预览 | `CodePreview`（配合 `canRunCodePreview`） | 业务自建 `<iframe srcdoc>` 运行 HTML 或 SVG 代码，自行拼沙箱权限、内容安全策略和主题变量 | 打开真实网址的网页预览不属于运行代码片段，不用这个组件 | 公开导出与本表由 `shared-capability-table-guard` 对照；用法见 [README](../README.md#代码运行预览) |
| 单行名称的中间截断 | `MiddleTruncateText`（手写 DOM 用 `renderMiddleTruncateText`，判断是否真被截短用 `isMiddleTruncateTextTruncated`，拆分规则纯函数 `splitMiddleTruncateText`） | 文件、文档、文件夹、项目等名称用 `text-overflow: ellipsis` 只截末尾，丢掉扩展名和版本号；或自行按字符数切片拼省略号 | 句子类标题、正文和说明文字沿用末尾省略；`CustomSelect` 的选项标签用 `optionLabelOverflow: 'middle-ellipsis'` | 公开导出与本表由 `shared-capability-table-guard` 对照；用法见下文“名称的中间截断” |
| 悬浮提示与状态反馈 | `HoverTooltip`（及 `data-linnya-tooltip`、`useHoverTooltipService`）、`NotificationBar`、`useCopyFeedback`、`Skeleton`、`SkeletonBlock`、`SkeletonRows` | 在图标按钮或截断控件上滥用原生 `title` 充当悬停气泡，或另建独立全局 toast 队列与加载脉冲样式 | `<iframe>` 无障碍标题使用原生 `title`；`CustomSelect` 开启 `showOptionLabelTooltip` 时仅对真实截断项按需设置原生提示 | 候选清单跟踪静态 `role="tooltip"` 与新增 `@keyframes`；全局通知统一走 Host `app/notification` |
| 导航、标签、分区、筛选、日历、周期与颜色 | `SegmentedTabs`、`OptionGroup`、`NavList`、`NavListItem`、`TagChip`、`StatusBadge`、`PageSectionHeader`、`FilterMenu`、`FilterConditionChip`、`MonthCalendar`、`SimpleDatePicker`、`TimePicker`、`RecurrenceFields`、`ColorSwatchGrid`、`ColorPickerPanel`（配合 `createColorPickerOptions`）、`ColorEditor` | 手写 `role="tablist\|tab"` 分段切换条、拿 `SegmentedTabs` 选设置或显示方式、手写凹槽加抬起当前项的切换按钮、标签胶囊关闭按钮、工具条上按一个字段选一项的筛选按钮与带清除的条件标签、选重复方式与星期钟点的周期编辑行、月历网格、颜色圆点选择面板、HSV / RGB 滑杆取色面板，或用 `<input type="color">` 打开系统取色器，或给侧栏入口、导航项、主从列表条目手写行高、悬停与选中样式 | 工作区多文档主标签栏（含拖拽排序与右键菜单）及编辑器业务内容色板定义归对应业务 domain | 候选清单跟踪静态 `role="tablist\|tab"` 与原生控件净增 |
| 图标、滚动、时序、本地化、字体栈与主题 | `/icons`（`LinnyaIcon`、`LinnyaLoadingIcon` 及平台图标）、`/scroll`（`useOverlayScrollViewport`）、界面调度（`useTimer`、`useRepeatingTimer`、`useFrameBatch`、`useFrameLoop`、`onNextFrame`、`onNextPaint`、`onBrowserIdle` 等）、`/localization`、`/font-stack`（`resolveBrowserFontStack`、`formatCssFontFamilyStack`）、`/theme`、`/version`、`/tokens.css`、`/styles.css` | 在按钮里手写重复的平台 `<svg>`、页面滚动区裸露浏览器默认滚动条、渲染端直接调用 `setTimeout` / `requestAnimationFrame`、在插件复制字体回退表或旧样式变量 | 插件专属图形、Slides 内容绘图 SVG、局部小容器使用统一 scrollbar token 常显滚动条 | **阻断**：渲染端原生定时器/帧回调门禁、`lint:style`（覆盖 Host 与全部官方插件 renderer 目录）及 `guard:renderer-ui-boundary`；候选清单跟踪内联 `<svg>` |

### 阻断规则与候选清单命令

1. **直接阻断的 ESLint 规则**（作用于 `apps/renderer/**` 与 `packages/plugins/*/src/renderer/**` 生产源码，测试夹具除外）：
   - `linnya-reuse/no-tippy-import`：禁止导入 `tippy.js`（存量 0）。
   - `linnya-reuse/no-floating-ui-import`：禁止在 `@linnya/renderer-ui` 之外导入 `@floating-ui/*`（仅豁免上述两处非标准锚定场景）。
   - `linnya-reuse/no-script-menu-roles`：禁止脚本通过 `setAttribute('role', ...)` 或 `.role = ...` 手写 `listbox`、`option`、`menu`、`menuitem`。
   - `linnya-reuse/no-compute-anchored-position`：禁止在 `@linnya/renderer-ui` 之外导入或调用底层 `computeAnchoredPosition`。
   - `linnya-reuse/no-native-select`：禁止 Vue `<template>` 中使用原生 `<select>`。
   - `linnya-reuse/no-toolbar-menu-chevron`：禁止在 `ToolbarButton` / `ToolbarColorButton` 里写静态向下的 `ChevronIcon` 拼下拉，改用 `ToolbarMenuButton`（带输入框的组合框展开按钮标 `aria-haspopup="listbox"` 时放过；编辑器“收起命令条”按钮 1 处冻结在 `eslint-suppressions.json`）。
   - `linnya-reuse/no-custom-menu-transition`：禁止给菜单和下拉面板另写 `<Transition>`，改用 `ToolbarMenuButton` 或 `DropdownTransition`。
   - `linnya-reuse/no-manual-popup-position` / `no-manual-popup-position-in-template`：禁止手写 `position: fixed` 摆放浮层，改用 `useAnchoredPosition`。
2. **插件样式统一检查**：`pnpm run lint:style` 同时检查 `apps/renderer/**/*.{css,vue}` 与 `packages/plugins/*/src/renderer/**/*.{css,vue}`。
3. **只读候选清单诊断**：运行 `pnpm run diagnostic:reuse-candidates <baseRev> <headRev>`（可加 `--json`），按两个 Git 提交对比输出全仓及新增 `.vue` 的原生控件与共享组件成对计数，以及改动文件中净增的原生控件、静态 ARIA 角色、`Teleport`、视口尺寸读取、全局输入监听、内联 `<svg>` 与 `@keyframes`。

### 导航列表

`NavList` 是竖排条目的容器（只管 4px 间距，`role` 由调用方给），`NavListItem` 是一行，渲染为原生 `button`：

```vue
<NavList role="listbox" aria-label="标签">
  <NavListItem
    v-for="tag in tags"
    :key="tag.id"
    role="option"
    :selected="tag.id === selectedId"
    :aria-selected="tag.id === selectedId"
    @click="select(tag.id)"
  >
    {{ tag.name }}
    <template #trailing>{{ tag.count }}</template>
  </NavListItem>
</NavList>
```

- `selected` 只改外观；当前页用 `aria-current="page"`，页签用 `role="tab"` 与 `aria-selected`，选项用 `role="option"` 与 `aria-selected`，都由调用方写在条目上，组件不猜。键盘在页签之间移动等交互仍归调用方。
- `icon` 插槽放 18px 图标（对辅助技术隐藏）；`trailing` 插槽放数量、类型、未读徽标，靠右等宽。
- 字号继承外层；选中底色是组件 token `--linnya-ui-nav-item-selected-bg`，调用方不重定义。
- 条目本身要打开一个浮层菜单时，用组件暴露的 `element` 作锚点和外部触发器。

### 文本搜索

从 3.36.0 起，菜单与短列表可以从包根复用两种搜索方式，参数与结果见[搜索定义](../src/features/text-search/definitions/textSearch.ts)。

- 只筛选用 `matchesSearchQuery`。`fields` 传界面上看得见的文字，界面上不显示的英文名、内部标识和同义词放进 `options.aliases`（自 3.37.0）。按空白分词，各词可分别命中不同字段，顺序不限，缺一个词就排除该项。空白查询保留所有项。例如“邮箱”的别名是 Email，输入“mail 邮”也能找到它。别名用户看不见，所以只认至少两个字符、从某个词的开头开始的命中（开头、分隔符之后、小写转大写处、一段汉字的第一个字），汉字别名的拼音和跳字也须从词首起步；汉字查询词照常按子串命中。这样输入“b”不会因为 Number、Checkbox 带出“数字”“复选框”。
- 需要排序或高亮用 `matchSearchText`。传单段原文和查询，空白查询或没有命中时返回 `null`。按 `score` 从大到小排，完全相同优先，其次是开头、包含、拼音、原文跳字。多词取最弱一档。`ranges` 给出各词首次命中的原文区间，按位置排序，重叠或相邻的片段会合并。下标按 JavaScript 字符串计，包含 `start`，不包含 `end`，可以直接截取原文。

两种方式都忽略大小写，全角 ASCII（U+FF01–FF5E）和全角空格（U+3000）与半角等价。输入“ｅｍａｉｌ”可找到 Email。原文没有直接命中时，只有纯拉丁字母的词才尝试匹配含汉字的字段（自 3.38.0）。拼音从某个汉字开头起算，连续若干字，每个字打全拼或首字母、可以混打，最后一个字可只打开头：“youxiang”“yx”“youx”“yxiang”“邮 xiang”都能找到“邮箱”。多音字只认它在这个词里的读音：“hang”能找到“行高”，“xing”不能；“j”找不到“日期”。v 代替写作 ü 的音节，例如“lvse”找到“绿色”。

拼音读音表约 30 万字节，第一次需要拼音时才加载（自 3.38.0）。加载完成前只按原文匹配。在 `computed` 里调用搜索函数会在加载完成后自动重算；不在响应式环境里的调用方，先 `await loadSearchPinyin()` 再筛选。`CustomSelect` 的 `searchable` 菜单打开时就开始加载，无需调用方处理。

`subsequence` 默认关闭。只有明确开启并且词长至少两个字符时，才允许在原文中按顺序跳字，例如用“cblk”找 codeBlock。长列表容易出现无关结果，建议只在快捷命令这类短菜单中开启。拼音不跳字。

### 菜单与下拉

标准选择器和动作菜单统一使用 `CustomSelect`。自动模式的菜单默认挂到 body，贴着触发器定位、放不下翻到另一侧，不会被弹窗或滚动容器裁切；不需要这种行为的菜单显式传 `:use-portal-to-body="false"`。里面放了选择器的面板如果自己监听“点外面就关闭”，用 `containsWithControlledPopups(panel, node)` 代替 `panel.contains(node)`，否则点菜单项会先关掉面板。动作菜单需要传入 `semantic-role="menu"`；手动模式还要传入真实的 `parent-is-open`，有按钮触发器时同时传 `external-trigger-ref`，确保键盘焦点进入菜单并能正确归还。归还只在焦点随菜单收起而丢失时发生：选项动作已把焦点交给菜单外的元素（就地改名框、弹出的输入框、对话框）时，菜单不会再抢回来，调用方直接聚焦即可，不需要推迟到菜单收起之后。

选项多到需要找时（例如二十多种列类型），开 `searchable`（自 3.35.0）。自 3.36.0 起按[文本搜索](#文本搜索)规则筛选，保持原顺序，不开启跳字。显示文字优先取 `text`，未提供时取 `label`。用 `keywords` 补充英文名和别名，无需补拼音；它们按上面的别名规则命中（自 3.37.0）。`searchPlaceholder` 写清在搜什么（如“搜索列类型”）。焦点留在搜索框，上下方向键移动高亮，Enter 选中。分组用 `isGroup` 标题项表达，筛选时只保留有命中项的组并隐藏分隔线。子菜单里的项不参与搜索。

删除、移除等会去掉内容的动作项写 `variant: 'danger'`（标签显示错误色），放在最后一组并用分隔线隔开，规则见[设计规范](./design.md#910-菜单)。

二级动作通过 option 的 `children` 表达，主菜单和普通子菜单由组件内部的同一份标准选项渲染合同负责。业务组件不得复制子菜单按钮、选中态、禁用态或图标模板；内容不是标准选项列表时，才使用 `BaseDropdown` 或 `CustomSelect` 的明确面板能力。

普通子菜单的两级列表按窗口可用尺寸限制面板，内容通过原生滚动完整访问，不限制选项数量。方向键或 Enter/Space 展开后，组件在面板可见时才进入首个或已选子项；hover 不移走当前焦点。父菜单滚动或窗口 resize 时子层更新位置，父项完全离开可见区域后关闭该子层及其后代。关闭、切换父项或卸载会取消尚未完成的焦点交接。紧凑菜单（`variant="minimal"`）按内容定宽，最大到普通子菜单的 320px 与窗口可用宽度；标签超长时省略，快捷键保持完整，菜单不出现横向滚动条。

`isPanel`、`isColorPicker` 和 `panel` slot 保留各自内容布局，普通列表的滚动限制不裁剪这些控件；自定义面板的内容滚动仍由其 owner 管理。manual 模式保留原位子菜单，调用方仍负责根菜单位置及外层 containing block；本合同不修正业务根菜单本身的边缘定位。

手动模式菜单自己管开关时，写法固定为：外层定位容器 `Teleport` 到 body，样式用 `useAnchoredPosition` 的 `style` 再合并层级（`rendererUiOverlayLayer('portalMenu')`），整体包一层 `<DropdownTransition leave-only>`；里面放 `CustomSelect`。入场方向变量随定位样式继承到菜单表面，左对齐的菜单从左角长出来、右对齐的从右角、翻到上方换成下沿的角。按钮式菜单 `gap` 用默认的 8px。工具条上的按钮直接用 `ToolbarMenuButton`，不必自己写这一套。

业务确需保持交互不变并调整某个菜单节点时，使用 `classNames` 或 option 自身的 class 字段注入业务命名空间 class；`.select-*`、`.option-*` 和 `.custom-select__*` 属于 package 内部实现。独立业务面板只可通过 `DROPDOWN_SURFACE_CLASSES` 复用标准 surface，不借用内部 options class。

选择面板需要向上展开时，传入 `options-motion-direction="up"`；不要覆盖包内私有 transition class。

自定义 `arrow-icon` 插槽时，通过 `classNames.trigger` 映射的触发器及其 `aria-expanded` 驱动辅助箭头的展开态；主操作图标保持静止。箭头尺寸、方向和旋转动效遵循[展开箭头规范](./design.md#101-展开箭头)，面板继续使用组件自带的进入与退出过渡。触发器在默认箭头一侧按“箭头位置 + 箭头尺寸 + 文字间隙”预留空间，选中文字不会贴到箭头；业务自绘并绝对定位 `arrow-icon` 插槽时，如果仍使用默认触发器内边距，箭头应放在同样的右侧位置，或在自己的触发器 class 上给文字留出相同的间隙。

菜单宽度受限且选项名称可能很长时，传入 `option-label-overflow="ellipsis"`；选项是文件名、文档名这类结尾有区分度的名称时传入 `option-label-overflow="middle-ellipsis"`，截中间保留结尾（`showOptionLabelTooltip` 照样只对真被截短的项给提示）；若还需要在鼠标停留时阅读完整名称，使用 `option-label-overflow="marquee-on-hover"`。后者只滚动真实溢出的标签，并在 reduced-motion 环境保持静态省略号。默认值是 `visible`，不会改变既有菜单布局。

选项较少、需要让当前选择在菜单里一眼可辨时（例如界面语言），传入 `show-selected-checkmark`：每个可直接选中的选项右侧保留一个定宽对勾槽位，选中项显示对勾，未选中项留空，切换选择时标签宽度不变；对勾颜色跟随选中项文字色，槽位对辅助技术隐藏，选中语义仍由 `aria-selected` 表达。带子菜单的父项右侧已有箭头、行内数字项右侧是输入控件，不占槽位。菜单面板与触发器同宽，触发器按内容收缩时可能装不下“文字 + 槽位”，调用方需要给选择器根节点（`class` 会落在它上面）设置合适的 `min-width`，业务不要复制菜单模板。默认值是 `false`，不会改变既有菜单外观。

同一个动作菜单里既有“几选一”又有开关（例如“2 位小数”和“千分位”）时，开关项给 `toggle: true`（自 3.41.0），用 `selected` 表示开着。它按 `menuitemcheckbox` 暴露、由 `aria-checked` 表达状态，开着时只显示强调色对勾，不铺选中底色，免得和当前选中的那一档看起来一样。开关项总有对勾槽位，不需要另开 `show-selected-checkmark`。

需要连着勾几项的菜单（例如按标签筛选），给这些项加 `keepOpen: true`（自 3.49.0），通常与 `toggle` 一起用：每次点击照常交出 `value`，菜单、已展开的子菜单和焦点都留在原处；调用方更新 `options` 后勾选随之刷新。“清除”这类做完就结束的动作不要加，让菜单照常关闭。

### 名称的中间截断

单行名称（文件、文档、文件夹、项目、知识库等）放不下时截中间，规则见[设计规范 3.3](./design.md#33-数字与长文本)。Vue 模板里把名称文字换成 `<MiddleTruncateText :text="name" />`，放在原来承载名称的元素里；外层元素只需能被约束宽度（块级、或 `min-width: 0` / `overflow: hidden` 的弹性子项），并去掉自己的 `text-overflow: ellipsis`。手写 DOM 的位置（编辑器节点视图、画布卡片）用 `renderMiddleTruncateText(element, name)`，结构与组件相同；需要判断此刻是否真被截短（例如决定给不给提示）用 `isMiddleTruncateTextTruncated(element)`。拆分规则是纯函数 `splitMiddleTruncateText`，两段拼回等于原文，`textContent` 不变。

- 组件只管显示：完整名称的悬停提示、`aria-label` 仍由调用方按原有语义给出。
- DOM 里只有完整名称一个文字节点，两段显示文字由样式从属性画出：`textContent`、`innerText`、复制、读屏、页内查找和探针的 `text=` 定位拿到的都是完整名称。
- 已知限制：省略号画在前段放得下的最后一个字之后，前段剩下的不足一个字的宽度会留白，省略号和尾段之间可能有约一个空格（中文最多接近一个字）的空隙；纯 CSS 拿不到字形边界，要消掉需要逐个测量文字宽度，目前不做。宽度不到“2em + 尾段”时（例如 74px 宽的文档标签），前段只留一个字加省略号，尾段末尾也出省略号，如“Q… v4-no…”。
- 不要把它包在另一层 `text-overflow: ellipsis` 里；不要把句子性质的标题改成中间截断。

### 悬浮提示

`HoverTooltip` 与 `IconButton` 共用一个提示服务，区分指针与键盘两种真实交互来源：指针移动到触发器上时显示（首次等待 500ms，相邻控件之间无延迟），键盘导航形成 `focus-visible` 焦点时立即显示。窗口失焦会关闭现有提示；重新激活窗口本身不会恢复旧提示，必须等待新的指针移动或键盘导航，避免 Chromium 恢复历史焦点时误弹出。组件与浏览器状态机现由 package 拥有；Linnya Host 在 app-level orchestration 中把主进程 `BrowserWindow` 广播适配为 `HoverTooltipWindowFocusPort`，package 和插件都不读取 `window.electronAPI`。运行在 Host 组件树中的插件自然继承该 port；独立 browser consumer 未注入时使用同语义 DOM 事件。

### 通知

用户已能看见的结果不重复提示。全局通知由宿主 `useNotificationStore` 的 `show` 或插件 `showWorkspaceNotification` 提交，参数为本地化文字、类型和选项。第三参只接受操作和保留策略。`action` 提供 `label` 与 `onClick`，需要用户处理的报错可用 `persistent`。保存失败等有明确重试目标的报错使用 `recoveryKey`，成功后按同一键调用宿主的 `hide` 或插件的 `hideWorkspaceNotification`。操作和关闭按钮由 `NotificationBar` 绘制。

[全局通知区](../../../apps/renderer/app/notification/README.md) 在右下方最多叠放三条，避开右侧对话与文档底栏。成功和说明显示四秒，提醒八秒，普通报错十秒。悬停或内部获得焦点时暂停。相同通知合并，调用方不自行计时或定位。

复制按钮从 `@linnya/renderer-ui` 使用 `useCopyFeedback`，反馈两秒后回到空闲状态。列表可使用项目标识区分反馈目标。按钮上已显示结果时不另发通知。

## 操作按钮

`ActionButtons` 不理解保存、生成、权限或 loading 等业务状态；调用方通过
`is-primary-action-disabled` / `is-secondary-action-disabled` 明确投影是否可操作。主操作视觉只能通过
`primary-variant="default|danger|accent"` 三选一，不能用多个布尔 prop 组合。`accent` 表达较轻的品牌强调，适合 AI
辅助等入口，但不携带 AI 业务语义。紧凑卡片或工具条需要胶囊按钮时，显式传入 `shape="pill"`。需要把
`aria-*`、`aria-busy`、`data-*` 等属性加到真实按钮节点时，使用 `primary-button-attributes` 或
`secondary-button-attributes`。

按钮尺寸或排列由业务 owner 定制时，把自己的 class 放到组件根 `class` 以及对应的
`primary-button-attributes.class` / `secondary-button-attributes.class`，不要引用 `.action-buttons-container` 或
`.linnya-ui-button*`。自 2.6.0 起两个按钮由 `BaseButton` 渲染：default → primary、danger → danger、accent → soft，
次操作 filled / ghost / plain 对应同名层级，高度为 `--control-height-sm`。

### BaseButton

```vue
<BaseButton variant="outline" tone="accent" size="lg" shape="pill" block @click="createKnowledgeBase">
  <template #icon><AddIcon /></template>
  新建知识库
</BaseButton>

<BaseButton variant="primary" size="md" :disabled="!canInsert" @click="insert">插入引用</BaseButton>

<BaseButton variant="primary" type="submit" form="secret-form" :disabled="submitting">发送</BaseButton>

<!-- 占满宽度的主操作用 tint 浅底，避免整条深色色块 -->
<BaseButton variant="tint" size="lg" block :disabled="!canAdd" @click="add">添加</BaseButton>
```

- `variant`：primary / secondary / ghost / plain / danger / soft / tint / outline，选择规则见[设计规范](./design.md#92-按钮)。
  `tone`（accent / info / neutral / danger）对 outline 与 plain 生效；plain 的 danger 静止时保持中性、悬停才显示错误色。
  ghost 只认 `tone="danger"`：错误色文字常显、悬停出现错误色浅底，用于面板里单独一个的删除入口；列表里成排的行内删除仍用 plain 的 danger。
- `size`：sm / md / lg，对应 `--control-height-sm/md/lg`；与同一行的输入框取同一档。
- `shape="pill"` 只用于页面级入口；`block` 占满容器宽度，带图标时图标贴左、文字视觉居中。
- `type` 默认 `button`，提交表单时显式传入 `submit`；`disabled` 使用原生语义。
- 普通属性、`aria-*`、`data-*`、`class`、`style` 与事件都落在唯一的原生 `button` 上。业务只能定制外围布局，
  不覆盖 `.linnya-ui-button*` 内部选择器。

### IconButton

```vue
<IconButton :label="closeLabel" size="md" @click="close">
  <CloseIcon />
</IconButton>

<HoverTooltip :text="historyLabel" placement="bottom">
  <IconButton ref="historyButton" :label="historyLabel" :tooltip="false" :active="isHistoryOpen" @click="toggleHistory">
    <HistoryIcon />
  </IconButton>
</HoverTooltip>

<IconButton :label="deleteLabel" size="xs" tone="danger" @click="remove">
  <DeleteIcon />
</IconButton>
```

- `size`：xs / sm / md / lg，外框 20 / 24 / 28 / 32px，图标 14 / 18 / 18 / 20px；默认 sm。选择规则见[设计规范](./design.md#93-图标按钮)。
- `variant`：ghost（默认，透明底）/ subtle（静止浅底，用于与输入框并排的添加操作）/ overlay（叠在图片等内容上，白色图标，底条由容器提供）；`tone="danger"` 悬停显示错误色。
- `active` 只表达视觉上的选中 / 展开，语义由调用方补 `aria-pressed` 或 `aria-expanded`。
- `label` 同时是 `aria-label` 与悬停提示（共享提示服务绘制，不再使用原生 `title`）；外层已有自定义提示时传 `:tooltip="false"`，需要附加快捷键等内容时传 `tooltip-text`（`label` 仍是可访问名称）。
- 自己写样式的图标按钮不用 `IconButton` 时，用 `data-linnya-tooltip="文字"` 替代原生 `title`，并同时提供 `aria-label`。
- 模板 ref 拿到的是组件实例，原生按钮在 `element` 上；函数式 ref 用 `resolveIconButtonElement(el)` 取出。
- 按钮放在会 hover / 选中的行里时，在行的操作容器上设置 `--linnya-ui-icon-button-hover-bg: var(--linnya-ui-icon-button-hover-bg-raised)`；不要覆盖 `.linnya-ui-icon-button*` 内部选择器。

### LinkButton

用于“文字本身就是按钮”、不需要独立底色和内边距的行内操作：表格里的文件名与对话标题、顶栏面包屑返回父级、详情里的“清理”和“展开全部”、返回列表、外链与加载更多。

```vue
<LinkButton underline="hover" @click="openFile">
  <MiddleTruncateText :text="fileName" />
</LinkButton>

<LinkButton tone="secondary" underline="always" :disabled="clearing" @click="clear">
  清理
</LinkButton>

<LinkButton tone="muted" :aria-expanded="expanded" @click="toggle">
  {{ expanded ? '收起' : '展开全部' }}
  <template #trailing><ChevronIcon :direction="expanded ? 'up' : 'down'" /></template>
</LinkButton>

<LinkButton tone="accent" underline="hover" @click="openHelp">
  <template #icon><LinkIcon /></template>
  获取 API Key
</LinkButton>
```

- `tone`：`inherit`（默认，静止与悬停均继承外层颜色，适合由表格行控制悬停色的链接）、`secondary`（次级文字色，悬停提亮到主文字色）、`muted`（三级文字色，悬停提亮到主文字色）、`accent`（品牌强调色）。
- `underline`：`none`（默认）、`hover`（悬停时给文字加下划线）、`always`（常显下划线）。下划线只画在文字上，不划在图标下面。
- 字体、字号、行高与对齐全部继承外层；需要比外层更小或更粗时（如附注字号的“清理”或中等字重的返回按钮），在业务 class 上只写字号、字重、行高或外边距，不再重复写清零样式。
- `icon` 与 `trailing` 插槽放行首和行尾的装饰性图标（已对辅助技术隐藏），并与文字居中对齐；文字在 `min-width: 0` / `max-width: 100%` 约束下自动省略截断（放 `<MiddleTruncateText>` 时按中间截断）。
- 焦点环画在文字外侧，占四周各 4px。外层是表格单元、顶栏标题这类要裁切内容的容器时，用 `overflow: clip` 加 `overflow-clip-margin: var(--space-1)` 代替 `overflow: hidden`，否则焦点环会被切掉（这个属性不认两个变量相加的 `calc()`，会算成 0）。
- 根节点是原生 `<button type="button">`，属性、事件与 `class` 都落在它上面；模板 ref 通过 `element` 取得原生元素；`disabled` 走原生语义（变淡、光标恢复默认、无悬停反应）。不要覆盖 `.linnya-ui-link-button*` 内部选择器。

### 什么时候可以直接用原生 `<button>`

只有控件的形状完全由所在结构决定、套用共享按钮反而要把它的全部样式覆盖掉时，才允许直接写原生 `<button>`：

- **表头整格**：列头排序与列菜单触发区（如项目概览表头 `ProjectOverviewHeaderCell`），尺寸铺满整列并自带伸出列间距的命中区。
- **行号与结构手柄**：表格行/列拖动手柄与插入条（如编辑器 `TableStructureChrome`）。
- **页签**：带底线指示器或自定义布局的页面切换标签（如项目概览页签 `ProjectOverviewPageHeader`）。
- **缩略图与媒体卡**：图片、附件或主题插画的整块预览触发器（如对话图片附件画廊 `ConversationImageAttachmentGallery`、外观主题预览 `AppearanceTab`）。
- **可拖动排序的行里的手柄与行内按钮**：行本身用 `PopoverRow`，手柄和行尾操作由业务放进它的插槽（如显示与顺序面板 `VisibilityOrderPanel`、推荐筛选 `ProjectSavedFiltersBar`）。
- **整块覆盖的引导层**：覆盖整个输入区或空态表面的点击层（如未配置模型时的 `AiAssistantModelSetupOverlay`）。
- **浮在正文或画布上的胶囊**：贴着正文或画布内容定位的轻量浮标（如文档引用返回胶囊 `DocumentReferenceReturnPill`、顶部更新提示胶囊 `UpdateEntry`）。

使用原生 `<button>` 时必须同时满足五条条件：

1. 显式声明 `type="button"`（表单提交按钮才写 `type="submit"`）。
2. 有可访问名称（可见文字、`aria-label` 或 `aria-labelledby`）。
3. `:focus-visible` 焦点环清晰可见（使用共享焦点 token，不能只换一点底色，也不能写 `outline: none` 消掉焦点）。
4. 禁用态使用原生 `disabled` 属性，不只靠样式变灰或脚本拦截。
5. 按钮内部不再嵌套另一个按钮或可交互控件。

除以上结构性场景外，一律使用 `BaseButton`、`IconButton`、`LinkButton`、`NavListItem` 或 `ToolbarButton`。

### Skeleton

```vue
<SkeletonRows v-if="isLoading" :label="loadingLabel" :rows="8" icon />

<Skeleton v-if="isDetailLoading" :label="loadingLabel">
  <SkeletonBlock width="20px" height="20px" radius="sm" />
  <SkeletonBlock v-for="width in LINE_WIDTHS" :key="width" :width="width" />
</Skeleton>
```

- `label` 必填，是 `role="status"` 的读屏文案；形状本身对辅助技术隐藏。
- 默认在 `--delay-reveal`（200ms）后淡入；确定会很久的加载可传 `:delayed="false"` 立即显示。
- `SkeletonRows`：`size` 为 sm / md / lg（28px、32px 单行；带 32px 图标的双行），`icon`、`trailing` 按真实行取舍；调用方用外层 class 对齐左右起点。
- `SkeletonBlock`：`width` / `height` 为 CSS 长度，`radius` 为 sm / md / lg / full；组合时宽度用固定序列，不随机。

## 选择控件的节点扩展

`TagChip`、`CustomCheckbox` 与 `CustomRadio` 只通过 `classNames` 暴露真实需要定制的节点。业务 class 应使用自身
domain/feature 命名空间；`.tt-tag-chip*`、`.checkbox-*` 与 `.radio-*` 都是 package 私有实现，不构成 CSS ABI。

```vue
<ActionButtons
  shape="pill"
  primary-variant="danger"
  primary-action-text="确认"
  secondary-action-text="取消"
/>
```

## 输入框

输入控件的焦点反馈统一只改变边框颜色，不新增外扩 `box-shadow`。如果输入区本身属于悬浮表面，可以保留各状态一致的基础阴影，但焦点态不能再改变阴影。

错误态（自 3.33.0）：`CustomTextInput` 与 `SecretInput` 在输入框上收到 `aria-invalid="true"` 时描边变为 `--color-error`，聚焦时也保持。字段级校验失败时给出错字段写这个属性，并把错误文字放在该字段正下方（设置表单用 `SettingsRow` 的 `error`）；与具体字段无关的失败（网络、服务端）才放在操作按钮附近。校验规则与错误文案仍属于业务 owner。

```vue
<CustomTextInput v-model="baseUrl" :aria-invalid="baseUrlError ? 'true' : undefined" />
```

### `CustomSlider`

用于设置等级、缩放比例和颜色通道等有界数值。公开类型为 `CustomSliderProps`、`CustomSliderVariant`；从包根导入，不存在独立 slider subpath。唯一必填值 `modelValue` 是 number；min/max/step 默认为 0/100/1，调用方提供有限数值、max > min、step > 0。控件保留原生 range 的值钳制和步进，业务校验仍属于消费者。

使用 v-model 或 `model-value` + `update:model-value` 接收连续数值；每个原生 input 事件只通知一次。程序更新 props 不会产生编辑事件，blur、卸载也不会额外提交。需要“应用/取消”的场景先绑定业务草稿，随后由业务按钮提交。

`variant="default"` 用于设置表单，`variant="compact"` 用于画布工具条或紧凑面板。通过外层 label、aria-label 或 aria-labelledby 提供可访问名称；原生 Arrow/Home/End 步进与禁用语义保留。标准焦点框由组件提供，reduced-motion 关闭滑钮过渡。class/style/id/aria/data 直接透传唯一 input，业务 class 只设置布局宽度或 flex，不复制 track/thumb CSS、不写私有进度变量，也不自行 watch/nextTick 更新 DOM。

当前只覆盖横向单值滑块；精确数字输入使用 `CustomNumberInput`。颜色 HEX/HSV 换算、缩放 fit/manual 模式、设置持久化均留在原业务 owner。

### `SecretInput`

用于 API Key、访问令牌和密码等需要隐藏内容的单行输入。组件统一管理明文显隐和可访问文案；focus 由整个组合控件承接，输入框与右侧显隐按钮的边框会同步变化。业务层只负责值、占位文案、禁用条件和校验。

```vue
<SecretInput
  v-model="apiKey"
  placeholder="请输入 API Key"
  autocomplete="off"
/>
```

如果业务语境需要比“显示/隐藏敏感内容”更具体的辅助文案，可以传入 `show-label` 和 `hide-label`。普通文本不要使用该组件，应继续使用 `CustomTextInput`。

### `CustomTextInput`

用于普通单行输入。组件内部维护 draft，避免父组件只在 `change-value` 提交时导致输入被旧值覆盖。

```vue
<CustomTextInput
  v-model="nameDraft"
  placeholder="名称"
  size="compact"
  @change-value="saveName"
/>
```

内联编辑、属性面板这类“平时像文本，hover/focus 才显出控件”的场景，使用无边框模式：

```vue
<CustomTextInput
  v-model="locationDraft"
  placeholder="+ 所在地"
  size="compact"
  :bordered="false"
  @change-value="saveLocation"
/>
```

搜索框需要显式清除入口时使用 `type="search"` 和 `clearable`。组件会隐藏浏览器原生清除按钮，统一使用共享 `CloseIcon`，并在清除时同步发出 `update:modelValue` 与 `change-value`。

需要在框内左侧放图标（例如搜索的放大镜）时用 `icon` 插槽（自 3.22.0）：图标尺寸随 `size`（默认 16px、紧凑 14px），文字自动让到图标之后；图标对辅助技术隐藏，输入框仍要有 `placeholder` 或 `aria-label`。不要再用 `<label>` 包原生 `<input>` 自己拼搜索框。

```vue
<CustomTextInput v-model="query" type="search" clearable placeholder="搜索文件名和正文">
  <template #icon><SearchIcon /></template>
</CustomTextInput>
```

### `InlineTextInput`

用于“点一下才出现、改完就消失”的短文本编辑：文件与对话重命名、画布连线标签。常驻的属性字段仍用
`CustomTextInput`（需要时 `:bordered="false"`）。

```vue
<InlineTextInput
  v-if="renaming"
  v-model="nameDraft"
  aria-label="重命名"
  @commit="saveName"
  @cancel="renaming = false"
/>
```

- 编辑中只有一种外观：28px 高、主题色细描边、不透明底色、主文字色，字体继承所在位置。
- `multiline` 为真时渲染自动折行增高的 `<textarea>`（外观与单行一致，用于可能折行的标题原位重命名）：回车提交、`Shift+Enter` 既不换行也不提交，粘贴的换行符会自动剔除，Esc 取消、失焦提交、输入法组字规则与单行一致。
- `variant="inline"`（默认）嵌在列表行里，从被替换文字的起点开始占满剩余宽度，与行首图标保持原有间距。
- `variant="floating"` 浮在画布等内容上：宽度随文字在 96–280px 间伸缩、文字居中，带浮层阴影；位置由宿主决定。
- 回车与失焦发出 `commit`，Esc 发出 `cancel`；一次编辑只结束一次，提交后宿主卸载或移走焦点不会再次提交。
  输入法组字中的回车与 Esc 留给输入法。键盘事件不再冒泡，宿主快捷键不会在编辑时触发。
- 默认挂载即聚焦并全选。从 `CustomSelect` 菜单的“重命名”打开时照常使用：菜单收起时焦点已在编辑框里，不会再还给触发器。
  只有会在稍后无条件抢焦点的入口，才传 `:autofocus="false"` 并在它之后调用组件暴露的 `focus()` / `select()`，
  否则失焦会立刻结束编辑。
- 组件不做校验与保存，不管理“正在编辑哪一项”；名称清洗、失败提示与重试仍由业务 owner 负责。

### `CustomTextarea`

用于普通多行输入。需要“随内容增高，到最大高度后内部滚动”时开启 `autoGrow`。

```vue
<CustomTextarea
  v-model="noteDraft"
  placeholder="说明"
  :bordered="false"
  auto-grow
  :auto-grow-min-height="28"
  :auto-grow-max-height="160"
  @change-value="saveNote"
/>
```

如果某个业务场景必须继续使用裸 `textarea`，自动增高逻辑应复用：

```ts
import { applyTextareaAutoResize } from '@linnya/renderer-ui';

applyTextareaAutoResize(textarea, {
  maxHeight: 200,
  scrollToBottomWhenCursorAtEnd: true,
});
```

`maxHeight` 省略时表示“只随内容撑开，不出现内部滚动”，适用于 LaTeX / Annotation 这类编辑器浮层。

## 滚动条

滚动条不是一个 Vue 组件，目前分为两种标准接法。

### 页面级滚动：hover 显示

大面积滚动容器、消息流、侧栏等页面级区域，优先使用 `@linnya/renderer-ui/scroll` 的 OverlayScrollbars 接入。完整说明见 [Renderer UI Scroll Capability](../src/scroll/README.md)。

```vue
<div
  ref="hostRef"
  data-overlay-scroll-theme="linnya"
  data-overlay-scroll-visibility="strict-hover"
>
  <div ref="viewportMountRef">
    <!-- 内容 -->
  </div>
</div>
```

```ts
import { useOverlayScrollViewport } from '@linnya/renderer-ui/scroll';

const overlayScroll = useOverlayScrollViewport({
  bindings: {
    hostRef,
    viewportMountRef,
    viewportRef,
  },
});
```

`strict-hover` 的语义是：未 hover 时隐藏滚动条，hover 或交互时显示。适合消息流、侧栏这类滚动条长期存在但不应抢视觉的位置。

### 小区域滚动：常显原生滚动条

textarea、下拉列表、代码块、小型面板内容等局部滚动区域，使用原生滚动条，并统一 token：

```css
.your-scroll-area {
  overflow-y: auto;
  scrollbar-gutter: stable;
}

.your-scroll-area::-webkit-scrollbar {
  width: 10px;
  height: 10px;
}

.your-scroll-area::-webkit-scrollbar-track {
  background: transparent;
}

.your-scroll-area::-webkit-scrollbar-thumb {
  border: 2px solid transparent;
  border-radius: var(--radius-md);
  background-color: var(--scrollbar-thumb-color);
  background-clip: content-box;
}

.your-scroll-area::-webkit-scrollbar-thumb:hover {
  background-color: var(--scrollbar-thumb-hover-color);
}

.your-scroll-area::-webkit-scrollbar-corner {
  background: transparent;
}
```

精确宽度方案不得在同一个滚动容器上再设置非 `auto` 的 `scrollbar-color` 或
`scrollbar-width`。Chromium 会优先使用标准属性并覆盖 `::-webkit-scrollbar`，导致
`width` / `height` 看似已经修改、实际却不生效；需要标准属性时就不要再依赖伪元素的精确宽度。

已有可参考实现：

- `packages/renderer-ui/src/features/text-entry/styles/CustomTextField.css`
- `packages/renderer-ui/src/features/select-menu/styles/CustomSelect.css`
- `domains/workspace/styles/components/sidebar/CreateProjectModal.css`
- `domains/editor/styles/features/citation/CitationEditPanel.css`

选择规则：

- 需要“平时不打扰，hover 才显示”：用 `@linnya/renderer-ui/scroll` overlay。
- 需要“输入框/下拉/小面板里超过最大高度后可滚”：用原生 scrollbar token 常显样式。
- 不要让裸浏览器默认滚动条出现在产品 UI 里。

## 模态框层级

`Modal` 默认使用普通业务弹窗层级。业务弹窗中触发的全局确认框统一使用
`AlertDialog`；它会通过 `Modal` 的 `layer="alert"` 稳定显示在发起方之上，不能依赖
Teleport 到 `body` 后的 DOM 顺序。普通业务代码不要自行设置弹窗 `z-index`；跨 owner 层级由
`@linnya/renderer-ui` 的 `--linnya-ui-layer-*` token 与 `rendererUiOverlayLayer()` 共同拥有。

## 模态框的显示与卸载

`Modal` 的进场与离场都由 `isVisible` 的变化驱动：挂载时已可见会播放进场（`appear`），`isVisible` 变为
`false` 时播放离场，结束后发出 `after-leave`。**不要**写成 `:is-visible="true"` 再由外层 `v-if` 挂载与卸载：
卸载会把 Teleport 里的内容立即移除，离场动画没有机会播放。

弹窗由一个“可能为空”的值驱动时（正在编辑的条目、正在看的文档），用 `useModalPresence(source)`：

- `retained`：作为挂载条件与弹窗数据（`v-if="retained"`），值变空后保留到离场结束；
- `visible`：传给弹窗的 `isVisible`；
- `onAfterLeave`：绑到弹窗的 `after-leave`，离场结束才放下保留的值。

弹窗内部草稿只在打开时初始化的，给每次打开一个新编号并作为 `key`，离场途中再次打开会换一份新草稿。
内容来自共享 store、关闭时会被清空的弹窗，在弹窗内部对 store 里的值调用 `useModalPresence`，渲染保留的值。

## 模态框内容与滚动

`Modal` 只负责跨业务稳定的弹窗骨架：遮罩、标题、关闭入口、视口边界、滚动模式和可选
footer。表单规则、列表状态、保存流程、错误处理仍属于各自 domain / feature。

标题旁的来源或状态标签通过 `title-extra` 插槽传入，合同见
[`ModalSlots`](../src/features/overlays/definitions/modal.ts)。该插槽只补充标题信息，不替换标题或关闭按钮；
不要从业务 CSS 覆写 Modal 内部标题选择器，也不要通过绝对定位把正文标签移到标题行。
刷新这类作用于整个弹窗内容的轻操作通过 `header-actions` 插槽传入，固定在标题行右侧、关闭按钮之前；提交类操作仍用 footer。

### 滚动模式

`scroll-mode` 只有两个值：

| 模式 | 滚动所有者 | 适用场景 | 业务要求 |
|---|---|---|---|
| `content`（默认） | Renderer UI Modal 的内容区 | 普通表单、详情、提示，以及整体内容随数据增长的弹窗 | 默认 slot 根节点负责语义 padding，不要再创建承担整窗内容的纵向滚动容器。 |
| `internal` | 业务内部的明确容器 | 日志、上传任务、双列表、固定工具栏或固定操作区 | 默认 slot 根节点必须形成 `flex: 1; min-height: 0` 的约束链，并只在真正的列表/日志区域设置 `overflow-y: auto`。 |

普通表单优先使用默认模式：

```vue
<Modal
  :is-visible="visible"
  title="编辑模型"
  scroll-mode="content"
  @close="close"
>
  <div class="model-form">
    <!-- 整体内容由 Modal 内容区滚动 -->
  </div>

  <template #footer>
    <div class="model-form-footer">
      <ActionButtons />
    </div>
  </template>
</Modal>
```

只有业务内部列表需要独立滚动，才使用 `internal`：

```vue
<Modal
  :is-visible="visible"
  title="任务日志"
  height="640px"
  scroll-mode="internal"
  @close="close"
>
  <div class="task-dialog">
    <div class="task-toolbar"><!-- 始终可见 --></div>
    <div class="task-log"><!-- 只有这里滚动 --></div>
  </div>
</Modal>
```

```css
.task-dialog {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-height: 0;
}

.task-log {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
}
```

不要因为组件内部存在 textarea、下拉选项或代码块，就把整个弹窗改成 `internal`。这类有
独立交互含义的小区域可以按自身最大高度滚动；`scroll-mode` 只决定“整窗剩余内容”归谁
管理。

### Header、footer 与尺寸

- Header 始终固定，由 Renderer UI Modal 提供。
- 需要在长内容或小视口下持续可见的确认、取消、保存操作，放进 `#footer`；不要把操作区
  留在默认 slot 的滚动正文末尾。
- `#footer` 只提供固定布局位置，不包含业务按钮、业务状态或统一 padding。业务根类负责
  自己的间距和 `ActionButtons` 排列。
- `height` 表示期望固定高度；未传时使用 `max-height` / `min-height` 自适应。两种高度模型
  都会服从当前视口并保留安全边距，不能假设传入的固定高度一定完整生效。
- `internal` 模式要让内部滚动稳定生效，固定高度弹窗优先传 `height`；自适应弹窗则必须
  保证从默认 slot 根节点到滚动容器的每一层都有可收缩的 flex 高度约束。

### 强制边界

- 同一份整窗内容在同一方向只能有一个滚动所有者。禁止让 `.modal-content` 和业务列表
  同时承担同一内容的纵向溢出。
- 禁止业务 CSS deep override `.modal-content`、`.modal-container` 或 `.modal-footer` 来改变
  滚动和高度语义；需要改变职责时必须使用公共 prop / slot。
- `content` 模式使用 `scrollbar-gutter: stable both-edges` 保持左右对称。业务 slot 根节点
  继续负责语义 padding，但不得根据当前 10px 滚动条宽度扣减或补偿 padding。
- 不要用额外 wrapper、运行时判断或临时 `if/else` 同时兼容两套滚动所有权。调用方应根据
  真实场景选定一种模式并完成布局约束。
- `AlertDialog` 使用 `internal`，长文案在自己的 copy 区滚动，操作区放固定 footer。业务
  弹窗内的确认操作继续调用 `AlertDialog`，不要自行复制嵌套 Modal 层级。

验收弹窗时要验证业务结果：长内容能否完整访问、滚动时标题和关键操作是否仍可见、内部
列表是否能到达首尾、小视口是否仍能关闭或提交。不要用测试锁死 scrollbar 宽度、padding、
颜色或整页 UI snapshot。

浮层先后：`Modal`、`AlertDialog`、`ImagePreviewModal`、`CustomSelect`、`BaseDropdown` 与日期、时间面板按打开顺序进入同一份浮层栈，
Escape、遮罩点击与键盘焦点都只交给最上面一层（规则见 [README 的浮层栈](../README.md#浮层栈)）。最上层的 `closeOnEsc`
为 `false`（例如处理中）时，本层不关闭，Escape 也不会落到下面的层；弹窗里开着下拉时，第一次点遮罩只关下拉。

业务自有的全屏模态浮层（如设置窗）调用 `useModalOverlay({ active, containerRef, onEscape, onBackdropClick })`，
容器加 `tabindex="-1"`，遮罩元素写 `v-on="backdropListeners"`，不要自己监听 document 的 Escape、写 Tab 循环或用
`@click.self` 关闭。业务想让某个输入框先得到焦点，打开后照常调用它的 `focus()` 即可。自写的临时面板要参与 Escape
与遮罩先后时调用 `useEscapeLayer({ active, onEscape })`。确认框默认 Enter 是确认，后果严重、可能被误触的用
`default-action="cancel"`。业务弹窗内需要确认时走 `AlertDialog` 的既有上层语义。

作用于页面的全局快捷键（例如关闭标签、保存文档、打开查找面板）先看 `isModalOverlayOpen()`：弹窗开着时不要动被盖住的页面。
放行的按键会交给系统默认处理（`⌘W` 会关闭窗口），需要时接住（`preventDefault`）再返回。

页面里某一张卡片或某一块内容自己的快捷键，监听写在它的根元素上，不写在 document 上：用户在别处关弹窗、关菜单时也会按 Esc，
监听整个页面会替用户执行他没看着的操作，跳过、提交这类不能撤回的操作尤其如此。快捷键提示只在焦点位于其中时显示。

相邻限制：背景不会 inert；页面上的临时浮层（Host、插件各自的菜单和 Popover）不入栈，仍自己处理 Escape 与外部点击。
会开在弹窗里、或打开后会叠上弹窗的临时浮层改用 `useEscapeLayer`，不能通过滚动模式或业务 CSS 顺带修补先后。

## 插件 renderer 使用

插件不能从 `apps/renderer/**` 引入宿主内部组件。基础控件直接从 Renderer UI package 取；只有依赖
Host 状态、权限或业务 port 的能力才通过按语义命名的窄 SDK 门面使用：

```ts
import {
  ActionButtons,
  AlertDialog,
  BaseDropdown,
  CustomCheckbox,
  CustomRadio,
  CustomSelect,
  CustomTextInput,
  CustomTextarea,
  ImagePreviewModal,
  Modal,
  SimpleDatePicker,
  TagChip,
  TextPopover,
  TimePicker,
  applyTextareaAutoResize,
} from '@linnya/renderer-ui';

import type { ModalProps, ModalScrollMode, ModalSlots } from '@linnya/renderer-ui';
```

插件拿到的 `Modal` 与宿主遵守同一公共契约：默认 `scroll-mode="content"` 保持兼容；插件
只有在自身组件明确拥有列表/日志滚动时才选择 `internal`。插件同样通过 `#footer` 固定
关键操作，不得依赖宿主 `.modal-content` 的 DOM 或 CSS 实现细节。

旧 `@plugin/renderer/toolUi` runtime facade 已删除。工具 presentation 类型直接从 type-only
`@linnya/plugin-host-contract/renderer/toolUi` 导入，payload decoder 由各插件 feature 拥有；新增插件 UI 必须直接依赖
`@linnya/renderer-ui`，不得把基础组件或通用 decoder 重新放回 Host facade。

## 新增 Renderer UI 能力

新增、抽取或公开 Renderer UI 能力时，必须遵循 package README 的
[新增通用组件设计规范](../README.md#新增通用组件设计规范)。本指南只提供消费方式和示例，不另行维护一套较短、
容易漂移的准入规则。

## CommandBar

从 package 根导入。停靠在画布或文档顶部的命令条表面，内部放 ToolbarGroup 与 ToolbarButton。组件只负责外观（4px 内边距、10px 圆角、默认底色与 `--shadow-command-bar`），默认 `role="toolbar"`，调用方补 `aria-label`。位置（例如顶部居中的 `position: absolute; left: 50%; transform: translateX(-50%)`）、显隐和命令都由调用方负责；class、style 与事件落在根元素。同族的小浮起控件需要相同阴影时用 `--shadow-command-bar`，不要再手写三层阴影。

## FloatingToolbar 与 ToolbarGroup

从 package 根导入。传入必需的 show 与 position，通过默认 slot 放置按钮、输入和 ToolbarGroup。position 的 top／left 使用所在定位容器的 CSS 像素；组件本身不做选区定位或自动切换方向。需要测量时从组件实例 element 获取真实根元素。

用 ToolbarGroup 表达需要分隔的控件组，也可在组内嵌套子组。非末尾组自动生成 1×16px 分隔线；默认 4px flex gap 加上分隔线自身 2px margin，使线两侧到控件边缘各留 6px。不要额外插入 divider、为分隔线补 margin 或穿透私有伪元素。组件没有独立 spacing prop；普通按钮间距与组间分隔由共享样式统一负责。

事件、class、style、aria/data 属性透传到根元素；原生输入保留默认聚焦和键盘行为。文本编辑器若需防止按钮按下破坏选区，在自己的消费端设置 mousedown 策略，不要让所有业务共用一次 preventDefault。位置更新、outside click 和业务状态由调用方拥有。


## ToolbarButton、ToolbarColorButton、ToolbarMenuButton 与 DropdownPanel

紧凑工具条按钮使用 ToolbarButton，label 同时提供提示与可访问名称；active 表达展开或格式状态，disabled 使用原生禁用语义。颜色入口使用 ToolbarColorButton 的 kind（text/background）、color 和 expanded。color 是调用方解析后的 CSS 值，文字色固定复用 A 标识、背景/填充复用 EditIcon 标识；无需再在业务中拼 SVG、字母和色条。

工具条上点开一个菜单或面板的按钮用 ToolbarMenuButton：默认插槽放按钮内容（图标、当前倍率等；颜色入口放 ToolbarColorSymbol），options 给动作菜单，select 事件拿到选中值；要放色板、链接输入框这类自绘内容时改用 panel 插槽，插槽参数 close 用于选完后关闭，面板里要先拿到焦点的元素标 autofocus。open 事件在展开前发出，用来准备面板草稿。tooltip 只在悬停提示要与 label 不同（附带快捷键）时给；align 为 end 时菜单右沿对齐按钮，用于工具条最右侧的“更多”；arrow 为 false 时不画箭头。弹出位置（离按钮 8px）、翻转、从哪个角长出来、退场、箭头动效、Esc 与点外面关闭都在组件里，业务只处理选中后的命令。画布、编辑器（命令条、选区浮条、表格浮条）与 Slides（元素属性浮条、缩放栏）的工具条都用它。

菜单移到 body 后不在工具条 DOM 里。浮动工具条判断“点到外面就收起”或交接输入焦点时，用 containsWithControlledPopups(toolbar, node) 代替 toolbar.contains(node)：它把工具条里展开按钮 aria-controls 指向的菜单也算进来。

非列表内容组合 BaseDropdown 和 DropdownPanel。BaseDropdown 持有原有开关、外部点击和 Escape 规则；受控消费者使用 manualMode/isOpen 和 open/close 事件。通过公开 DropdownActions 调用 open(event) 记录真正的触发器，closeAndFocus() 用于 Apply 或内层 Escape，close() 用于不搬移焦点的关闭。面板打开时是否保持编辑器选区或聚焦输入由消费端决定。

DropdownPanel 接收 show 和 direction（down/up；绑了 useAnchoredPosition 样式时以定位结果为准，不必再传），默认 slot 放业务表单，class/style/aria/data/事件落到面板本身，element 暴露实际 DOM 用于测量。位置、宽高和内容 padding 从根元素扩展；背景、圆角、阴影、展开/收起动画由共享包唯一拥有。show 变为 false 后退出动画仍可能保留 DOM，但元素已 inert；不要用“DOM 仍存在”判断面板仍可操作。

真实消费者参考 Editor 的 TextSelectionToolbar 与 Slides 的 ElementPropertyToolbar。前者保留 mousedown 选区保护和内容颜色，后者保留数字 pointer-down 交接、嵌套颜色草稿 Escape 与 typed intent；菜单都由 ToolbarMenuButton 打开、以窗口为界摆放，两者不 deep import 对方。CustomSelect 仍服务标准选项列表，与 DropdownPanel 复用主面板动效。
