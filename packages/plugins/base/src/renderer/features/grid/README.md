# Base 多维表格网格

本目录承载 `@plugin/base` 的虚拟化网格，统一消费共用合同 `BaseRowWindowSource`（含 `operations`、`columnOperations` 与 `layoutTarget`，来自 `@plugin/base/shared`），不直接接触数据库、IPC 或宿主内部域。

## 目录结构

| 目录 / 文件 | 职责 |
| --- | --- |
| [`definitions/`](./definitions) | 网格公开类型、本地文案键与中英文默认值表，以及按 `BaseColumnTypeId` 索引的列显示/编辑登记表接口 |
| [`functions/rowPositionMapping.ts`](./functions/rowPositionMapping.ts) | 固定四档行高（36 / 56 / 88 / 128）下的算术行窗口计算、超长表物理高度比例映射、近处 1:1 滚轮增量与键盘步进 |
| [`functions/rowWindowCache.ts`](./functions/rowWindowCache.ts) | 分块窗口缓存（默认每块 200 行）、同块合并请求、块数与单元预算上限淘汰、按滚动方向预取、筛选/排序条件透传与世代丢弃 |
| [`functions/columnLayout.ts`](./functions/columnLayout.ts) | 行号固定格宽（按最大行号位数加宽）、按当前视口宽度收敛实际左冻结列（至少给滚动区留 200px，连标题列都放不下时只固定行号，保存的冻结设置不动）、行尾操作列、可见列投影集合与单侧遮挡细线计算 |
| [`functions/gridSelection.ts`](./functions/gridSelection.ts) | 基于稳定 `rowId` / `columnId` 的活动格、跨窗口矩形选区、全选与键盘导航规则 |
| [`functions/cellEditors.ts`](./functions/cellEditors.ts) 与 [`cellEditorRegistrations.ts`](./functions/cellEditorRegistrations.ts) | 按全部 `BaseColumnTypeId` 登记的显示/编辑/粘贴解析规则、多行截断与增高边界、草稿生命周期状态机、输入法组合保护与版本冲突流转 |
| [`functions/cellValueParsing.ts`](./functions/cellValueParsing.ts) | 复用 `@app/schemas` 语义解析的数字、日期、日期时间、勾选、网址、选项色令牌与结构化值（关系、图片、交给谁、周期）格式化/解析纯函数 |
| [`functions/gridFloatingEditorAnchor.ts`](./functions/gridFloatingEditorAnchor.ts) | 浮层编辑器在目标格滚出视口或被虚拟滚动回收后的视口边缘锚定计算 |
| [`functions/gridClipboard.ts`](./functions/gridClipboard.ts) | TSV 与 HTML 选区序列化（保留引号、换行、空格子、前导零）、对外公式中性化及单次复制上限校验 |
| [`functions/gridPasteAndFill.ts`](./functions/gridPasteAndFill.ts) 与 [`gridClipboardParsing.ts`](./functions/gridClipboardParsing.ts) | TSV/HTML 矩阵解析、活动格/选区展开、非文本列按共享语义规则解析与向下/向右类型化填充规划，以及整批原子校验与逐格问题收集 |
| [`functions/filterNewRowCells.ts`](./functions/filterNewRowCells.ts) | 从视图筛选推出新建记录必然满足的单元格（根 all、all 子组、单项 any；equals/checked 真/单项 any_of/references/actor_is/日期列 today），跳过冲突值和只读、系统列、生成列、不允许重复的列 |
| [`functions/gridStructureOps.ts`](./functions/gridStructureOps.ts) | 列宽钳制（最窄 64px）与已加载行自适应估算、首列固定下的列拖序与隐藏校验、无排序约束下的行手动拖序规划 |
| [`functions/colorEditorRows.ts`](./functions/colorEditorRows.ts) | 颜色列编辑器的行与存储值互转、粘贴一串色值拆成多行 |
| [`functions/gridColumnMenu.ts`](./functions/gridColumnMenu.ts) | 列头菜单动作生成、全部列类型及选项类别/颜色选项、编辑选项归一化校验与视图失效引用提示格式化 |
| [`functions/columnMenuRegistry.ts`](./functions/columnMenuRegistry.ts) 与 [`columnMenuOptions.ts`](./functions/columnMenuOptions.ts) | 列头菜单按类型登记的表（`Record<BaseColumnTypeId, …>` 穷举 21 种，漏登记编译不过）与整份菜单的拼装：专属 → 编辑列 → 插入 / 复制 / 隐藏 / 冻结 → 排序 → 筛选 / 分组 → 生成 → 删除；排序两项的说法也登记在这里（例如日期“最早 → 最晚”、复选框“未勾选在前”），工具条排序面板按每行的列取同一套说法；各类型能在菜单里直接改的显示设置在 [`columnMenuSettings.ts`](./functions/columnMenuSettings.ts)，命令交给 `useGridColumnMenu.triggerSettingCommand`，与编辑列对话框共用写入和撤销；`BaseGridColumnMenu.vue` 只按结果渲染与分派，不写类型判断 |
| [`functions/columnChoiceFilter.ts`](./functions/columnChoiceFilter.ts) | 单选、多选、状态列在列头菜单里就地筛选：读出当前勾选、按一次点击改写筛选、列出用到筛选的列（列头标记用） |
| [`functions/columnFormat.ts`](./functions/columnFormat.ts) | 列显示设置按类型取键（键表是共享的 `BASE_COLUMN_FORMAT_KEYS`，撤回快照只含本类型认的键）、编辑列对话框的格式草稿与改动判断 |
| [`functions/columnIngestSource.ts`](./functions/columnIngestSource.ts) | 绑定自动录入来源列的生效锁定判断（`isSourceLockedColumn`）、来源展示名与表头 `LockIcon` 提示文案格式化 |
| [`orchestration/`](./orchestration) | 按职责拆分的编排模块：滚动与窗口（`useGridViewportScroll`、`useRowWindowController`、`measureRuntimeScrollCap`）、列布局（`useGridColumnLayout`）、选区与键盘（`useGridSelectionAndKeyboard`）、就地编辑与异常/冲突恢复（`useGridEditController`）、跨窗口复制（`useGridCopyController`）、粘贴与填充（`useGridPasteAndFill`，组合成批写入与问题格 `useGridBatchWriter`、超出表底先确认再追加行 `useGridPasteAppend`、填充柄 `useGridFillHandle`）、列/行交互操作（`useGridStructureOps`）、列头菜单（`useGridColumnMenu`，组合列变更写入通道 `useGridColumnMutations`、格式与显示方式提交 `useGridColumnFormatCommit`、编辑列对话框 `useGridColumnEditDialog`）以及薄入口组合器 `useGridRuntime`；`createTableRow` 收拢五个单条新建入口的落库、撤销与筛选隐藏通知 |
| [`ui/`](./ui) | 组合各网格视图的 `BaseGrid.vue`、`BaseGridHeader.vue`、`BaseGridStatusBanners.vue`、`BaseGridCellDisplay.vue`、`BaseGridCellEditor.vue`（`layout="in-flow"` 供记录详情原位编辑）、`BaseGridEditorPopover.vue`（网格与详情共用的浮层编辑表面）、`BaseGridOpenConflictButton.vue`（唯一值冲突说明后的“打开该记录”，格内、浮层与详情共用）、`BaseGridFloatingEditor.vue`（网格格子锚定与滚出视口处理）、`BaseGridRowMenu.vue`（网格行菜单与详情“更多”共用）、`ui/editors/`、`BaseGridColumnMenu.vue` 与 `BaseGridColumnDialogs.vue` |
| [`styles/`](./styles) | 入口 `baseGrid.css` 按固定先后引入各分块：骨架 `baseGridLayout.css`、格内编辑 `baseGridEditor.css`、列头 `baseGridHeader.css`、行首控制 `baseGridRowControls.css`、底部统计 `baseGridSummary.css`、对话框内容 `baseGridDialogs.css`，以及格子、列菜单、工具条、生成与任务各自的样式；同等权重的规则靠先后生效，调整引入顺序前先核对覆盖关系。全部消费 `@linnya/renderer-ui` 语义与刻度令牌 |

## 关键不变量

1. **行方向不建位置表**：单视图内行高统一（36 / 56 / 88 / 128，分别显示 1 / 2 / 4 / 6 行并超出截断），可见行号由逻辑滚动偏移按算术直接求得；当逻辑总高度超过运行时滚动高度上限时，原生滚动条按比例覆盖首中尾，滚轮与键盘仍按 1:1 逻辑像素逐行推进，避免压缩取整跳行。
2. **列方向虚拟化与投影**：表头行、表体、数据行、组头与表尾“新建记录”条的内联宽度只写内容宽（`totalContentWidth`），视口更宽时由 CSS `min-width: 100%` 铺满；视口的 `ResizeObserver` 回调只更新 `viewportWidth` / 视口高度供虚拟化与“滚到某列”使用，不改任何 DOM 尺寸，避免侧栏开合时行比容器宽而闪出横向滚动条。中间滚动列由 `@tanstack/vue-virtual` 虚拟化；窗口读取只请求冻结首列与当前虚拟窗口中的列，横向滚出新列时按块增量补取并合并单元格值与宿主 `presentation`。
3. **选区与草稿独立于 DOM**：活动格、跨窗口选区与就地编辑草稿均按稳定的 `rowId` + `columnId` 保存在外层状态中；虚拟滚动卸载行 DOM 时不丢选区、不丢草稿。
   - 打开文档或切换视图后没有选区。网格视口仍可接收键盘焦点，首次方向键选中第一条可见记录的首列。行窗口更新只补齐已有选区的行 ID。
   - 从空白处按下鼠标左键会取消单元格选区，手柄拖动松手仍保留选区。表头、行号格、工具条、详情和编辑浮层继续各自处理交互。编辑中的 `Esc` 先退出编辑，再按 `Esc` 取消选区。
4. **全部列类型显示、就地编辑与滚出视口规则**：
   - 默认行高下，图片缩略图与多图数量角标在单元格内垂直居中。其余三档行高沿用各列的首行顶对齐规则。
   - 全部 `BaseColumnTypeId` 均在 `DEFAULT_GRID_CELL_EDITOR_REGISTRY` 按类型登记。货币、百分比、电话、邮箱、评分、自动编号、颜色七种只换显示的列在 [`displayColumnRegistrations.ts`](./functions/displayColumnRegistrations.ts) 登记，取值规则与后端共用 `shared/features/displayColumns`：货币、百分比、电话、邮箱、评分走格内文本输入（百分比草稿写百分数，输 25 得 25%）；评分显示星形，点星直接写分、再点当前星清空（登记项的 `resolveClickValue`）；电话、邮箱旁的按钮复制原文；颜色走浮层编辑器（一种颜色一行，直接改色号，或点色块打开共用的自定义颜色面板）。系统列（自动编号、创建时间、修改时间、修改人）不可编辑，后三种在 [`cellEditorRegistrations.ts`](./functions/cellEditorRegistrations.ts) 复用日期时间和执行者的显示；正在显示修改时间或修改人时，本地写入后重读该行，因为写入回执只带用户改的那几格。其余：文本、数字、网址走格内文本输入（网址显示为安全协议可点击链接）；勾选支持单击与空格键即时切换；单选、多选、状态（默认“图形 + 文字”）、日期、日期时间、关系（搜索目标表并标出回收站目标）、交给谁、周期（显示直接使用宿主 `presentation` 文字，不在网格重算业务规则）与图片（添加图片、切换封面与移除）走浮层编辑器。文件列的格子和浮层列表由 [`fileLinks`](../fileLinks/index.ts) 提供：能直接打开的点文件名交给 Host 打开，其他情况点文件名、状态字、`+N` 或“选择文件”打开浮层列表；拖入和粘贴文件经 [`useGridFileDrop`](./orchestration/useGridFileDrop.ts) 在原始事件里向 Host 取路径，粘贴文字按登记项只收绝对路径。
   - 浮层编辑表面 `BaseGridEditorPopover` 由网格格子与记录详情字段共用：宽度、内边距、按实际落点翻转的展开方向、点外部提交草稿（冲突待处理时除外）、`Esc` 只关本层（经 `useEscapeLayer`）都只在这里实现一份。
   - 浮层编辑器挂在网格根节点并传送到 `body`，独立于虚拟化行 DOM；正在编辑的格子滚出视口或被回收时，浮层保持挂载、草稿与筛选关键字不丢失、自动锚定到对应视口边缘并提供「定位回此格」按钮，用户仍可直接确认提交或按 `Esc` 放弃。
   - 点一下就写入的格子（勾选、点星评分）由 `useGridEditController` 排队写，一次只写一个：后一次点按等前一次写入（以及点按前刚失焦提交的编辑框）落定，再按最新的行版本和值计算、写入，各记一步撤销。双击一颗星只算点一次，双击勾选框和画着星的评分格都不进编辑框，评分用键盘输入或 `Enter` 进入编辑。记录详情共用这套规则，看板与画廊的卡片只显示、不可点选。
5. **输入法、多行编辑与版本冲突**：组合输入期间阻止 `Enter`、`Tab` 与 `Escape` 触发提交或取消；多行文本在格内展开自动增高 `<textarea>`（上限为视口主体一半，`Shift+Enter` 换行、`Enter` 提交）；提交带上开始编辑时这一格的值，同一行只有其他格被改过时照常保存；遇到 `version_conflict`（这一格本身被改过）时按容器无筛选重读远端最新值与版本，保留草稿并由用户明确选择「用我的」或「用最新的」。回执的行版本比开始编辑时多出不止一版，说明其他格也变了而本地还是旧值，这时缓存里的行版本不推进，由随后的变更通知重读整行。
6. **复制、粘贴与填充边界**：
   - 复制同时写入 `text/plain`（TSV）与 `text/html`（表格），保留引号、换行、空格子与前导零，对外正文对以 `=`、`+`、`-`、`@` 等开头的非数字文本加前导 `'` 防止表格软件按公式执行，并在 `data-base-raw` 保留原值供表内回贴无损还原；跨窗口复制按块拉齐并暴露进度与取消，上限为 10,000 行 / 50,000 格。
   - 空表引导的“从剪贴板粘贴表格”先把焦点放回表格，再经 Host 的窗口粘贴门面触发真实 paste 事件，由既有粘贴处理写表；只有在剪贴板没有可粘贴文本或触发失败时才显示快捷键提示。
   - 粘贴、填充（向下、向右循环照抄，不推断序列）、`Delete`/`Backspace` 选区清空与 `Cmd/Ctrl+X` 剪切（先复制成功后再清格，复制失败或取消不改动数据）统一映射到当前视图的可见行与可见列（筛选掉的行不受影响、隐藏列不占输入格、可见只读列占位并报错；系统列占位但略过，目标只有系统列时才报错），非文本列按 `CellEditorRegistry` 登记的共享语义规则（复用 `@app/schemas` 数字、日期、日期时间、勾选解析及选项名匹配）转换粘贴文本，结构化列（关系、图片、文件、交给谁、周期）允许空串清空、拒绝非空纯文本粘贴（文件列例外：收一行一个的绝对路径）且支持同列向下无损填充；单次上限 500 行，经 `source.operations.writeCells` 原子提交（全成或全退），任一格不合格即整批不写并逐格标出真正失败的单元格（忽略仅标记为 `rolled_back` 的回滚格）。
7. **记录动作只有一份**：复制、在下方新建、移入回收站由 `useGridStructureOps` 执行；可用性由 `resolveRowActionAvailability` 按 `source.operations` 判断，网格行菜单与记录详情“更多”（经网格公开的 `runRecordAction`）共用同一组判断与执行。
8. **列与行结构操作边界**：标题列固定在第一列，不可拖走、不可被其他列插到前面、不可隐藏；视图设有排序时禁止手动拖动行顺序并给出明确原因；列宽、列序、隐藏/恢复列走 `source.operations.saveViewColumns`，行新增走 `addRow`，多行删除与多行手动拖序走原子 `deleteRows` 与 `moveRows`（绝不前端逐行循环回退），删除后通过宿主通知提供撤销操作。
9. **列头菜单与失效引用**：单选、多选、状态列的“按此列筛选”在菜单里就地展开标签，可连续勾选、立即生效，与工具条筛选改的是同一条条件；“为空”与标签二选一。菜单表达不了的条件（不包含、条件组、满足任一条件等）和其他类型的列打开工具条筛选面板，这一列已有条件时接着改，不重复添加。列改名、删除（提交后提供撤回）、编辑选项（`select`/`multi_select`/`status`）与改类型（先调用 `previewType` 展示受影响数、清空数与样例再确认；遇 `preview_stale` 自动重新预览）走 `source.columnOperations`；编辑列对话框逐项提交，改型成功而改名等后续步骤失败时，对话框按回执里的 `column`（改型后的列定义）重建格式、选项和显示方式，只留下没提交的列名，再次保存不会把旧类型的设置当成改动；每一步真正写入了才记撤销，后端判定没有变化的不记；视图含 `invalidReferences` 时在网格顶部以 `role="status"` 明确提示。
10. **铺满 + 统一内缩的 chrome；行首行号格**：
   - 表头、格线、行底色与底部统计铺满编辑区左右，不留边。浮在表格上下的 chrome（视图页签、工具条卡片、Agent 审阅条、底部统计文字）统一离边 `--base-document-chrome-inset`（12px），这个变量只在 `baseDocument/baseTable.css` 的 `.base-document` 上定义，各 feature 只读取。
   - [表格通知](../../../../README.md#表格通知与操作反馈)统一进入宿主通知区。[表格样式](../baseDocument/baseTable.css)以求和栏和 Agent 审阅条的上沿为 CSS 锚点，两者并存时取更高的一条，审阅列表展开时一起避让。通知区水平方向仍由宿主避让对话栏。
   - 撤销和重做后，选区移到这一步改动的格子并滚到可见处：改动是连在一起的一片就选中整片，不相连时选第一格；整行恢复时选中这些行。行被当前筛选排除、列已隐藏，或这期间用户已点到别处、开始输入，选区不动。焦点不在网格里（例如在记录详情）时只移选区，不抢焦点。工具条点撤销、重做时，页面先把焦点交回表格内容区再执行，按钮随后变禁用也不会把焦点丢给页面。查找、撤销、重做的按键由 [`handleTableShortcut`](../../shared/functions/handleTableShortcut.ts) 统一判断：焦点在视图里由视图处理，停在页签、工具条上由表格页面转给当前视图。撤销拖行时回到整张表里的原位置，与当前筛选、分组无关。
   - 撤销跳过了其他人改过的记录时，工具条下方持续显示本表的冲突说明，用户可关闭，下一步操作也会更新这项状态。
   - 底部统计高 26px，比表头矮一档；底色与表体一致，列间不画竖线。每列的统计方式由 [`BaseGridSummarySelect`](./ui/BaseGridSummarySelect.vue) 用共享 `CustomSelect` 选择，箭头开合动画与悬停浅底都沿用控件自带的，占位文字和箭头指到这一格才出现。统计值跟随本列内容对齐：数字列靠右、箭头让到左侧，其余靠左，首格紧跟在记录数后面；放不下时先省略统计方式的名字。统计行与滚动轨道用 `overflow: clip`，焦点移到被裁掉的按钮时不会自己横向滚动、与上面的列错开。
   - 行号固定格最窄 52px，放得下 4 位行号；视图记录总数超过 4 位时每多一位加宽 8px（`resolveRowNumberColumnWidth`），冻结首列偏移、表头与底部统计随之后移。行号用题注字号等宽数字，与行勾选框、表头全选框在格内正中共用一条竖向中线。
   - 行勾选框与表头全选框在表格里是 14px（通过 `CustomCheckbox` 的 `classNames` 在表格作用域缩小，不改 renderer-ui 全局尺寸），整个 20px 的 label 都可点。
   - 拖动手柄悬停时叠在行号格最左侧（底色块 12×20，离格左沿 3px，与勾选框至少隔 3px），不推开数字和勾选框。它与编辑器块手柄一致：没有悬停提示（只保留无障碍名称）；悬停和按下时图标颜色与小圆角底色逐档加深。视图已排序等不能拖动的情况，原因放在点手柄打开的行菜单末尾，作为禁用项“拖动调整顺序”的说明。
   - 行拖动的放置指示线从行首铺到行尾，压过行号格与冻结列，横向滚动时整条可见。
   - 列宽手柄不在表头格里（格子 `overflow: hidden` 会裁掉边线右侧一半）：冻结列的手柄挂在紧跟自己格子的零宽粘性锚点里，滚动列的手柄与格子同在滚动轨道里定位。可点区以列边线（发丝线中心）为中心左右各 4px；手柄不是格子的后代，指针在上面时两侧表头都没有悬停底色和菜单箭头。悬停只显示表头内一条 2px 主题色圆头竖线（上下各缩 6px）；按住拖动时换成贯穿表头和可见表体的 1px 参考线，长度等于表头加可见表体高度，松手即消失。表头行横向 `overflow: clip`，最后一列手柄越过内容右沿的部分不会撑宽横向滚动范围。
11. **行详情展开入口**：悬停或选中行时在冻结首列右侧显示紧凑展开按钮（使用 `@linnya/renderer-ui` 的 `IconButton` + 翻转成右侧栏的 `SidebarIcon`；`FullscreenIcon` 只留给记录详情的“放大查看”），点击只向上发出 `openRowDetail(rowId)` 事件，不拦截单元格编辑也不耦合详情面板实现。
12. **视图工具条与分组网格**：`BaseGridViewToolbar` 作为独立 UI 块导出，复用 `@linnya/renderer-ui` 的 `CommandBar`、`ToolbarButton`、`FilterMenu`、`FilterConditionChip`、`DropdownPanel`、`CustomSelect` 与 `CustomTextInput`，离散列筛选走 `FilterMenu`，单层分组在未分组时用工具条菜单选列、已分组时打开 `BaseGridGroupPopover` 面板（列清单见 `ui/groupFieldOptions.ts`），其余/外部条件走 `FilterConditionChip` 展示与清除，排序支持最多三列标量字段，查找仅检索文本/网址列并在水位变化时重查；周期列编辑复用 `@linnya/renderer-ui` 的 `RecurrenceFields`（与一次性 `MonthCalendar`）；分组网格按 `source.groups` 扁平化为统一行高的组头行与数据行，组的先后取后端返回的顺序；折叠状态由表格页保存到视图的 `collapsedGroupKeys`，单独使用网格时只在本次会话内记住。
   - 排序、筛选、显示的列三个面板与看板、画廊的卡片字段面板共用插件级 [`BaseToolbarPanel`](../../shared/ui/BaseToolbarPanel.vue)：它负责传送、贴着按钮定位和层级，外壳、标题、分隔线、底部操作、空状态与可勾选行的数值逐项对齐 `CustomSelect` 菜单（四周 4px、行高 28px、行首 6px / 行尾 10px、16px 图标、悬停 `--color-bg-hover`），写在 [`toolbarPanel.css`](../../shared/ui/toolbarPanel.css)。`CustomSelect` 的 `.select-*` 是 renderer-ui 包内实现，不能借用；菜单数值变化时这里跟着改。点外部关闭和 `Esc` 仍由各面板自己处理（筛选要放过日期与时间面板，显示的列拖动中不关）。条件行里的控件统一 32px，控件之间与面板内边距同为 4px。
13. **Agent 改动角标**：当前审阅组中未查看的改格在右上角常驻显示 6px 小点，悬停提示「Agent 写入 · 时间」。单格打开、记录详情打开和完成审阅都会更新角标。无审阅组时不显示。每格来源仍由行窗口照常返回。详见[Agent 改动审阅](../../../../README.md#agent-改动审阅)。
14. **自动录入来源与列修改锁定**：
    - `gridColumnOf` 直接投影 `BaseColumn.ingestSource` 到 `BaseGridColumn.ingestSource`，不把来源锁定折算成 `column.readonly`，也不与 `agentLock` 混用。冻结列与滚动列头在 `ingestSource.active` 为真时均独立渲染 `@linnya/renderer-ui/icons` 的 `LockIcon`（支持悬停和键盘聚焦 `tabindex="0"` 提示来源与锁定状态）。
    - 普通锁定单元格单击仅选中并允许复制，绝不依赖 `open-cell` 事件判定编辑；双击或键盘编辑尝试（`Enter`、`F2`、IME 起始、直接输入可打印字符）弹出整列解锁确认 `AlertDialog`，确认后经 `columnOperations.apply({ kind: 'ingestLock', locked: false })` 解锁。单击即写值的 `checkbox`（含空格键）与 `rating` 星形点击在写入前拦截为解锁确认，不静默写值。批量粘贴、填充、清空与批量设值保持交由插件后端返回真实的 `source_column_locked` 错误展示。
    - 仅绑定来源的列在列头菜单展示「数据来源」子菜单（「管理数据来源」向上发出 `manageIngestSource(sourceId)` 定位到数据接入面板；「锁定修改」解锁需确认、重新锁定直接生效、解锁后保留子菜单）。编辑列对话框在同一权限分区并入只读「数据来源」与独立「锁定修改」开关，沿用既有「允许 Agent 编辑」。

## 筛选时新建记录

五个单条新建入口（工具条、行菜单/⇧Enter/底部新建/详情更多、分组头加号、看板泳道加号、看板和画廊卡片菜单的「在下方新建记录」）都调用 [`createTableRow`](./orchestration/createTableRow.ts)。它用 [`buildFilterNewRowCells`](./functions/filterNewRowCells.ts) 按视图筛选补齐新记录的单元格，调用方自带的分组、泳道和卡片标题覆盖筛选值；一次新建只记一步 `addRows` 撤销。有筛选时写入后用 `source.locate(buildViewRowQuery(table), rowId)` 核对新记录是否在当前视图，不在就通过 `showWorkspaceNotification` 提示「新记录不符合当前筛选，未在此视图显示。」并提供「查看记录」，操作沿用本视图的 `openRowDetail` 入口；页面组件卸载后 `emit` 不再触发父监听，点击不打开。没有筛选时不定位，新建失败仍由各入口按原方式提示。

## 行窗口发布

- `useTableView` 用容器、视图和查询条件确定 `rowQueryKey`。`layoutTarget.expectedLayoutRevision` 只参与布局写入的并发校验。列宽、列序、可见列和行高变更继续使用已显示的行块。需要首次展示的列或行时，按虚拟窗口增量读取。列宽预览留到新布局回到 Renderer。
- 筛选、排序、网格页签、写入后的失效通知和撤销重做走同一条刷新路径。`useRowWindowController` 在独立缓存准备新计数与当前渲染区的行块，完成后一起发布。准备期间继续显示已有窗口，查询切换会丢弃旧请求的结果。画廊或看板切回网格时，网格先接回上次发布的窗口，再处理当前视图的刷新。
- `useGridGrouping` 用新组计数计算待发布的扁平布局，再读取命中当前渲染区的每个展开组。结构和行块一起发布，组切换期间沿用上一份展示。
- 手动调序在发送移动前按落点映射已有行块，同时重定位活动格与选区起点、终点。分组时仅在组内调序，组首以真实记录为写入锚点。写入确认后保留乐观顺序，等新窗口到齐再对齐服务端；写入失败撤掉映射并还原选区坐标，沿用网格错误提示。
- 行窗口发布时用新缓存和查询定位选区端点，与行数据同批提交。分组按组内位置换算扁平行号，多选记录优先保留原组选中的出现位置。若记录从视图移除，选中相邻的数据行。网格的活动格、外框、填充柄和操作范围共用这份已接纳的选区。
- 用 `node scripts/e2e/base-plugin/grid-flicker.acceptance.mjs` 在隐藏 Desktop 探针逐帧验收。可指定 `ACCEPTANCE_EVIDENCE_DIR` 保存每项的帧采样、修订号和缓存状态。


网格批量选择动作、格内创建引用值、图片拖放上传和列新建分别由
`useGridBatchActions`、`useGridInlineCreation`、`useGridImageDrop` 和 `useGridAddColumn` 编排。
视图行查询和记录变更订阅来自行窗口运输层，Base 浮层的外部按压、可编辑目标判断由 Renderer 共用逻辑提供。


`useGridDataWindow` 管理普通与分组行窗口的切换、缓存和虚拟投影，`useGridRecordActions`
沿同一窗口定位、打开和新增记录。 `BaseGridRows.vue` 负责记录行及格子的展示和交互，菜单和空表操作各有入口。
网格与项目管理任务窗口共用逻辑行滚动的写入与原生事件回读。

复制、粘贴、清空、填充读取未缓存区域时，由当前显示窗口把屏幕行号映射到实际分组和组内偏移。组头没有记录身份。

方向键、PageUp/PageDown、Cmd+上下、Tab 换行和 Shift 扩选按[可停留行](./functions/gridRowAxis.ts)步进：分组时只数展开组的数据行，跳过组头和折叠组，再换回屏幕行号。

组头条数按归属展示。页脚总数、全选、批改均以当前筛选下的唯一记录集为准。统计只请求已选字段，分页游标固定数据水位，页间让出后端线程。整窗失效立即重算，逐行通知合并后重算，滚动取块不触发统计。

页脚条数和列合计取自同一份统计响应，加载中保留上一份完整结果。尚无统计结果、取消统计或读取失败时，页脚只从行窗口取条数。行窗口和选区独立发布，无需等待全表统计。
