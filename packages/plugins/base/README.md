# 多维表格

`base` 为项目文档树提供 `.base` 文档。侧栏新建的表可以打开、复制和移入回收站。新建空表只保存格式版本 `1` 和空的视图列表。首次绑定字段或编辑视图时升级为格式 `2`。每张副本有自己的节点与正文，移入回收站会保留正文。打开文档时先检查格式，遇到无法读取的内容会报错。

## 目录与入口

| 位置 | 职责 |
| --- | --- |
| [`src/backend/features/baseDocument`](./src/backend/features/baseDocument) | 文档类型钩子、内容校验和 `base_documents` 迁移。创建或复制时，节点、正文、只读文本快照在同一工作区事务里提交。 |
| [`src/backend/features/columnTypes`](./src/backend/features/columnTypes) | 13 种列的存储映射、校验、排序、文字投影与逐格改型规则。 |
| [`src/backend/features/recordQuery`](./src/backend/features/recordQuery)、[`rowWindow`](./src/backend/features/rowWindow) | 将视图条件翻译为记录查询，执行分页、定位、单格编辑，通过插件 IPC 交付窗口与变更。 |
| [`src/backend/features/columnManagement`](./src/backend/features/columnManagement) | 在同一个工作区事务内调用字段端口，更新布局、展示投影和可撤回凭据。 |
| [`src/backend/features/recordWrites`](./src/backend/features/recordWrites) | 按表绑定的列类型准备记录操作，调用记录端口原子提交，交付批次回执。 |
| [`src/cli`](./src/cli) | `linnya-base` 解析视图、查询与行编辑命令，按每条命令实际需要声明项目与会话文件权限。 |
| [`src/renderer/features/baseDocument`](./src/renderer/features/baseDocument) | 文件会话打开时读取布局。当前视图决定可见列、列宽、行高和查询条件；没有可见列时显示“还没有列”。 |
| [`src/renderer/dev`](./src/renderer/dev) | 开发页的挂载入口、合成数据源及其合同测试。独立页面的 HTML 和 Vite 配置在 [`dev/renderer`](./dev/renderer)。 |
| [`src/shared`](./src/shared) | 跨层定义及从插件声明派生的元数据。插件使用现有 Workspace 文档接口，文本投影仅供读取。 |

## 三处共用定义

通过 `@plugin/base/shared` 取用以下类型。网格的数据读写只依赖 `BaseRowWindowSource`。

- [列类型登记表](./src/shared/definitions/columnTypes.ts)定义首批 13 个标识及登记项。每项声明底层存储、校验、排序键、文字投影和可转换的目标类型。显示类型和存储分开命名，状态可复用单选存储。
- [行窗口数据源](./src/shared/definitions/rowWindow.ts)定义按容器、筛选、排序和可见列读取窗口、计数、按稳定行 ID 定位、订阅变更和带期望行版本的单格写入。行号从零开始，`limit` 为正的最大行数，游标从上一页末行之后继续。末页返回 `null`。变更通知后重取受影响的窗口，取消订阅使用 `subscribe` 返回的函数。
- [视图与命令回执](./src/shared/definitions/view.ts)定义网格、看板和画廊的布局描述，列的顺序与宽度、筛选、排序、单层分组和三档行高。筛选使用记录合同的 `all` / `any` 条件树，根下可以再嵌套一层。未设排序的视图没有排序条件，手动行序归记录。通用回执按 `ok` 区分成功结果与错误码、说明。布局写入后，同一文档可以保存多个独立视图。

## 列值与改型

后端通过[列类型入口](./src/backend/features/columnTypes/index.ts)按类型取登记项。`parse` 校验命令输入或存储值，成功后得到可直接交给记录端口的值。`null` 清格。读取没有值的存储键时，调用方传入 `null`。空文字、空选项与空引用列表也归为清格，`0`、`false` 和“不重复”的周期有值。

| 列 | 存储与写入 | 显示和排序 |
| --- | --- | --- |
| 文字、网址、数字、勾选 | 与列同名的存储。网址带协议，数字有限，勾选用布尔值。 | 文字和网址按 NFKC 折叠后的小写文字排序，数字按数值，勾选显示是或否。 |
| 日期、日期时间 | 日历日，或带时区且最多精确到毫秒的时刻。 | 保留原时区文字，时刻按绝对毫秒排序。 |
| 单选、状态、多选 | 单选和状态用 `select`，多选用 `multi_select`。写稳定选项 ID。 | 显示选项名，单选和状态按定义次序排序。多选保留选择顺序。 |
| 关系、图片 | `object_refs` 保存带种类的目标，`asset_refs` 保存资产 ID 及选定图片。 | 显示身份、保留次序，并标出选定图片。多选、关系和图片没有单值排序键。 |
| 交给谁、周期 | `actor` 保存执行者身份，`schedule` 保存时间表和下次时刻。不重复用空时间表，每天、工作日、每周、每月复用现有时间表。 | 执行者按种类与 ID 排序，周期按下次时刻排序。 |

`canConvertTo` 判断类型之间是否有转换路径。`convertBaseCell` 对一个原值给出结果，可转换时返回确切的新值和可能损失的说明，无法表示时返回清格及原因。原值损坏、类型不兼容或缺少当地零点偏移会中止转换。两者都不读写存储。

- 例如报价 `00123` 得到数字 `123` 并报告前导零会丢失。超出安全范围的整数、十进制读回不一致的数和“面议”都列为将清空。
- 单选、状态、多选互转沿用 ID。多项缩为单项会清格。文字转选项只使用目标定义中能唯一匹配的名称。生成新选项属于字段定义变更。
- 关系、图片、执行者和周期转文字时保留 JSON，回执说明文字不再具有原字段的行为。反向转换需要真实目标身份，文字不能直接转成这些列。目标是否可用由记录端口在写入时核验。
- 日期转时刻时，调用方提供指定日期当地零点的时区偏移。预览得到的带偏移值可原样提交。时刻转日期保留原偏移下的日历日并报告丢失时刻和时区。

## 独立开发页

在仓库根目录运行 `pnpm --filter @plugin/base dev`。在 Vite 打印的本地地址打开 `/dev/renderer/?rows=100000&columns=100&delayMs=20`。`rows`、`columns`、`delayMs` 均为非负整数，默认是 100000 行、12 列、0 毫秒。每次窗口请求独立延迟指定时长。

页面把同一份 `{ containerId, columnIds, source }` 作为 `table` 属性传给 `BaseGrid`，也通过 `window.baseFixture` 暴露给浏览器探针。容器是 `sample`，行 ID 从 `r0` 起，列 ID 从 `c0` 起。合成值由行列位置决定，手动顺序只生成请求的行列。显式排序会在内存建立一份全表行号索引。写入仅保留本次页面内的改动，过期版本会收到冲突回执。

## 并行修改约定

以下共用文件只由主线修改。功能分支在各自的功能目录开发，需要调整共用合同时交由主线统一登记。

- 插件声明 [`plugin.json`](./plugin.json) 和 [包元数据](./src/shared/manifest/basePlugin.ts)。
- 各层入口的登记，包括 [Backend](./src/backend/index.ts)、[CLI](./src/cli/index.ts)、[Renderer](./src/renderer/index.ts) 和 [Shared](./src/shared/index.ts)。
- [`src/shared/definitions`](./src/shared/definitions) 下的全部合同与常量。
- [Renderer 中英文文案表](./src/renderer/features/localization/messages.ts)。

## 验证

插件包内的 `typecheck` 和 `test` 分别检查四层源码以及列值与开发数据源。列值用例通过记录合同的[公开内存工厂](../../plugin-host-contract/backend/semanticRecordTestRuntime.ts)验证存储往返、改型值、版本冲突和目标失效时的原子回滚。仓库根目录的 `pnpm run smoke:plugin:base:artifact` 构建插件并在隔离环境验证磁盘加载、迁移与启停、卸载重装。文档操作经过真实 Workspace 的用例见[文档生命周期集成测试](../__tests__/baseDocument.sqlite.integration.test.ts)。

## Desktop 有数据表冒烟

从仓库根目录运行。选一个从未使用的探针名，以 `CI=1 pnpm -s probe up --name <实例> --mode bundled --size 1400x900` 启动独立空库。`CI=1` 可避免本地改动触发 Vite 整页重载。建表前，用 `status` 返回的 `workspaceDb` 只读核对 `semantic_tags` 的行数为 0。[Desktop 探针](../../../scripts/development/features/desktop-probe/README.md) · [冒烟夹具](../__tests__/fixtures/baseDesktopSmoke.ts)

1. 运行 `pnpm exec tsx packages/plugins/__tests__/fixtures/baseDesktopSmoke.ts create <实例>`。夹具经 `write_file` 建立 `验收.base`，经 `plugin_cli` 直接创建品名（文本）、金额（数字）、阶段（单选），并保存「全部」和「待审 · 金额降序」两个视图。记录输出的项目 ID 和文档 ID。后续每一步均以 `pnpm exec tsx packages/plugins/__tests__/fixtures/baseDesktopSmoke.ts <步骤> <实例> <项目ID> <文档ID>` 调用。
2. 打开「表格冒烟」项目的「文件」及「验收」，确认三列表头已显示、数据行数为 0。保持这一页打开，运行 `populate`。夹具核对 4 批共 200 行的提交回执；页面应出现「样品 001 / 1 / 完成」。网格的 `aria-rowcount` 包含表头，此时为 201。
3. 双击「样品 001」，全选并输入「页面已核验」，按 Enter 提交。运行 `edit`，它先从 CLI 读回页面所写值，再将同一行的金额改为 701。确认打开的页面同时显示「页面已核验」和 701。运行 `hide` 与 `show`，每步确认阶段列依次消失和恢复。这两个步骤经 CLI 保存当前视图的显示列。
4. 在「全部」点选「样品 002」，按两次 Shift+↓ 扩展到「样品 004」。运行 `delete`，夹具从真实网格选区读取三个行 ID，按当前版本经 CLI 原子回收，窗口应剩 197 行。将它输出的 `recycled` 作为 `restore` 步骤的最后一个参数。夹具先按 ID 读到 `inTrash: true`，再按回收后的版本恢复该行。页面应重新出现「样品 002」，共有 198 行。
5. 运行 `CI=1 pnpm -s probe restart --name <实例>`，再次从项目「文件」打开「验收」。运行 `verify` 核对行数、首行两格、恢复行与三列显示顺序。切换到「待审 · 金额降序」，应有 99 条记录，首行为「样品 200 / 200 / 待审」。
6. 从文件树的「更多选项」为「验收」创建副本并打开。用 `read structure` 取副本自己的金额字段 ID 和布局版本，经 `structure column-delete` 删除该列。副本应剩品名和阶段，原表仍显示三列及原金额。分别打开两表截图。
7. 在需要留证的步骤运行 `pnpm -s probe shot --selector .document-surface--base --name <实例>`，保存返回的 `artifacts[0].path`。用 `pnpm -s probe stop --name <实例>` 保留截图并结束该探针。

### 随包重启的登记诊断

带有表文档的项目重启时，Host 可能先记录一次 `document-type-load-failed-diagnostics`。本次探针读到 `nodeType=base`、插件已启用、`loader.status=not-published`，随后 loader 为 `success`，失败数为 0，原表可以打开。宿主的可用性查询在启用状态已到达而文档类型尚未登记时发出这条诊断；loader 在异步导入入口完成后才登记文档类型。复查时同时看这条诊断的 `loader` 字段、最终的加载结果和能否打开原文档。[Host 可用性查询](../../../apps/renderer/app/plugins/registry.ts) · [Renderer 插件导入与登记](../../../apps/renderer/app/plugins/loader/runtimeRendererPluginLoader.ts)

## 视图与引用预览

第一次修改布局会把空文档升级为格式 2。正文保存布局修订号、已有字段 ID 的呈现绑定和各视图。绑定可指定本表的列标题、文字多行或数字小数位设置。`editLayout` 在工作区写事务里校验期望修订、保存正文与只读快照。共享字段的定义、选项和格子值归宿主。复制布局会将列和视图条件指向副本字段。删除视图保留记录。

引用读取所选视图的可见列、前 8 行与匹配总数。宿主文档预览默认取第一个视图，无视图时按手动顺序取表的列。窗口、引用预览、VFS 和 CLI 均通过 `createSemanticRecordPort` 访问当前工作区与项目，写入执行者由 Host 绑定。字段通过同一工作区的 `createSemanticFieldPort` 读取。

## 表格页面

页面默认打开第一个保存视图，可在同一表内切换。未保存视图时按本表的字段绑定和手动行序展示。不同视图共用 `createBaseRendererRowSource` 的真实记录通道；切换后重新读取新视图，已经提交的布局变更通过工作区通知刷新。网格与空状态的样式均随插件声明加载。列虚拟化库 `@tanstack/vue-virtual` 是插件运行依赖，由 Vite 打入 Renderer，Vue 复用宿主提供的实例。

## 记录窗口

`createBaseRendererRowSource()` 把网格的 `BaseRowWindowSource` 接到插件 IPC。读取、计数和定位共享容器、条件与排序。视图最多保存三个不同的标量排序字段。每列的空值在升降序中均排最后，全键相同按手动位置和行 ID 排序。单选与状态按选项次序，时刻按绝对毫秒。多选和四种结构化列不能作为排序字段。分组只选一个标量或多选字段，使用原值分组。

列类型登记项的 `comparisons` 给出可用的记录比较。所有列均支持 `empty`、`not_empty`。文本与网址支持等值、否定和子串，数值、日期、时刻支持等值、否定、大小及闭区间，勾选支持 `checked` 和显式 `equals`，单选与状态支持等值和选项集合，多选支持选项集合，关系支持 `references`，执行者支持 `actor_is`。图片和周期只支持空值判断。比较值和选项身份遵循记录合同。

历史 `match/conditions` 视图在读取时映射到条件树，更新筛选时保存新格式。旧 `eq false` 仍要求显式写入 false；`gte/lte` 展开成含等号的任选子组。仅当子组因字段失效而变空时跳过整个子组；原本为空的新版 `any` 匹配零行。已不能解释的历史比较或日期分桶（例如按月）保留在正文，读取时返回 `invalidReferences`。新建、替换条件时直接报告不可用。

`groups(query, columnId)` 返回组键、行数和查询水位。多选行进入每个已选组，未填的组键是 `null`。把返回键作为 `group: {columnId, key}` 用于计数、定位、窗口和查找。`find(query, {columnIds, text, fromIndex, limit})` 在所选文本与网址字段中找子串，返回当前视图或组内从零开始的行号；同一行只算一次。续页从最后一个命中行号加一开始，水位改变后从头查。

范围请求用 `locate` 取得包含起始行的游标，翻页只投影指定列。水位过期时重新定位原窗口行号。按行 ID 反查名次需要分页读取身份，当前端口不交付反向索引。页面打开时经插件 IPC 订阅宿主已提交的项目变更。命令、其他页面和宿主字段端口使用同一条通知链；关闭文档或释放 Renderer 会话时取消监听。回滚没有通知。

一笔事务最多交付 100 个不同行 ID。普通编辑只使这些行的投影失效；需要重新定位时按当前视图核对窗口成员，只展开已变或新进入窗口的行。移动、回收、恢复及超过上限的批次重新读取整窗，字段定义变化会重读布局、选项与窗口。其他表的容器失效也会更新可见关系的目标状态。暂存最近四个窗口的投影供增量读取，换视图即释放。

输入期间保留草稿与开始编辑时的行版本。页面把收到的行身份合并，超过同一上限转为整窗失效；提交成功或取消后一次接纳待处理变更。同一行已由其他人修改时，提交显示版本冲突，草稿保留到用户取消。


## 网格编辑入口

正式页面从 `table.source.operations` 取得新增、移动、回收与恢复行、矩形写入和保存可见列的通道。合成开发源保留窗口和单格编辑。新增与移动的 `afterRowId` 指向同表的前一行，`null` 放在表头；位置按手动行序解释，显式排序的视图不提供手动拖动。若旧数据相邻位置键相同，无法保证精确插入时返回 `position_unavailable`，其他行的位置保持原样。

`moveRows`、`deleteRows` 接受同表 1 至 500 个不同的活动行及各自版本。移动按传入次序把整个块放到选区外的锚点之后，`null` 为表头。成功回执与输入同序。目标已回收、跨表、版本冲突或没有位置间隙时整批保持原状；提交成功后才一次推送变更。

`writeCells` 按行合并待写的格子，最多 500 个不同的行，一次提交。成功时每格获得规范化后的值与新行版本；业务拒绝时返回失败格与其余已回滚的格子，顺序与输入一致。传输失败或宿主没有确认提交时，调用方应重读窗口再决定是否重试。允许保留部分结果的大批粘贴显式调用 `writeCellChunks`。它按输入中各行首次出现的次序提交，`committedRows` 是已确认的行数。同一行的多个格子共用一个事务。

列宽与顺序写入带上 `source.layoutTarget` 的视图 ID 和布局版本，提交希望显示的活动列及宽度，至少一列。标题列固定在首位，沿用当前视图首列，没有可见列时取表的第一个活动字段。隐藏和恢复列均使用同一入口。没有保存视图时，首次调整建立一个网格视图。版本过期返回 `version_conflict`，已有视图中的隐藏列、筛选及排序保留。

## 项目会话里的命令

`linnya-base --help` 列出三组命令、可用参数、视图与操作文件的 JSON 示例和失败回执的读法。`read structure` 读取本表绑定和布局修订。`structure view-add`、`view-update`、`view-delete` 以该修订为前提。`read view` 取单个视图与布局修订，`read groups` 列出当前视图的组键与计数，`read find` 分页返回命中行号。`read rows`、`read find` 可用 `--group-key` 指定返回的 JSON 组键。`read rows` 分页读取指定视图，`read row` 按稳定行 ID 取已绑定列。`write delete` 把行移入回收站。活动窗口随即移除这行，`read row` 仍可按 ID 读取其 `inTrash`、值、位置和新版本。`write restore` 用该版本恢复原行。移动修改手动行序，显式排序的视图仍按列值排序。数据命令由当前 App 的 CLI bridge 传入项目和执行者身份。独立程序可查看帮助。

视图规格、补丁、新行和批量操作从 `conversation:/` 文件读取。`write batch` 默认在 500 项以内一次原子提交，超过 500 项或显式 `--mode chunked` 时使用宿主的 `writeSemanticRecordChunks`。它每批至多写 50 项，批间释放写锁并等待至少 5 毫秒。导入先校验文件与列值，输入错误在首次写入前返回。开始分批后，每次等待结束都会再核对表归属、字段绑定和追加位置。发生业务拒绝时返回失败项下标和首个未提交下标，已提交的前缀保留。单批成功返回按输入顺序排列的行 ID 与版本，大文件分批成功返回批数和总项数。每个已提交批次向订阅中的页面推送一次变更集合。

[命令集成测试](../__tests__/baseCli.sqlite.integration.test.ts) 经宿主的 CLI bridge 和会话文件暂存，从预置字段的项目文档库与记录内存合同读写，核对 5,000 行报价分批后的次序、视图投影、版本冲突与失败回滚。[窗口集成测试](../__tests__/baseRowWindows.sqlite.integration.test.ts) 覆盖 Renderer 请求经插件 IPC 到达同一记录端口和提交后的推送。[视图集成测试](../__tests__/baseViews.sqlite.integration.test.ts) 覆盖布局与引用预览。

## 字段管理与删除后的视图

建列通过当前表的标签管理字段。字段的身份、名称、存储、选项及值由宿主管理，表保存标签 ID、字段 ID 和呈现方式。新列追加到当前视图的可见列末尾，其他视图保留原布局。省略视图时使用第一视图，没有已存视图时显示本表的所有活动绑定。字段改名、删除、选项修改和存储改型影响工作区内共享此字段的对象。选项使用稳定 ID，类别和颜色省略时保留，传 `null` 清除。

删除字段后，各视图从可见列中移除它，读取时跳过引用它的筛选、排序和分组。筛选失效可能使返回的行增多。页面指出失效的字段与用途，命令的 `invalidReferences` 和引用预览也交付提示。表保留引用的原 ID、列宽与顺序，撤回后能恢复。期间只改视图名或行高会保留原条件；显式替换可见列、筛选、排序或分组，以新提交为准。同名新字段有自己的 ID。

存储改型先预览全工作区受影响数、清空数和当前项目的活动样例。确认交回原预览，若返回 `preview_stale` 须重新查看影响再确认。状态与单选之间的切换只改本表呈现，受影响值为零。已提交的改名、删除、改选项和改型可凭原表的 `changeId` 撤回；新建字段的合同不产生撤回批次，可用删除并保留删除回执。四种结构化列使用宿主的原生存储。

网格从 `source.columnOperations` 取得标签列表、改型预览和列变更入口，确认和撤回带当前布局版本。CLI 的 `read column-tags`、`read column-preview` 与 `structure column-*` 走同一后端，参数和会话文件样例见 `linnya-base --help`。文档 Hook 只能读取插件保存的展示快照，打开页面和 `read structure` 会通过完整连接重新读取宿主定义。其他入口改动字段后，离线文本投影可能落后于实时结构。

## 表标签与角色绑定

表类型声明 `ownsRecordTag`。宿主在新节点的写事务中创建专属标签，插件读出 ID 保存到布局，首列无需选择标签。复制时宿主在目标节点上创建独立字段、复制记录与角色绑定。插件在同一事务内按字段映射保存完整列清单（含隐藏列）、每个视图的列宽与次序、筛选树、排序、分组和只读展示快照。选项保留原 ID，自关联列指向副本标签。源表已删字段在副本中保留独立的失效提示，原表的撤回不会重新启用它。回收和恢复保留标签与布局，永久删除随节点级联清除本表布局与撤回凭据。

有专属标签时，建列只需表 ID、字段规格与布局版本。旧表只有一种字段标签时自动沿用，多标签或未绑定的旧表可在建列规格中传 `tagId`。已有字段首次管理仍可用 `--tag`。关系列必须提供当前项目的 `targetTableId`，由插件解析目标表的活动标签。旧目标表归属不明确时返回 `invalid_tag`。标签约束对所有带该标签的对象生效，旧表共用标签时也遵循这条规则。字段改型合同只接受目标存储类型，改成关系时无法同时指定目标标签。

角色由字段端口按标签保存在 `base` 命名空间。`read column-roles` 读取当前绑定，`structure column-roles` 用当前布局版本更新状态、执行者、到期以及任务约定的其他字段角色。值是活动字段 ID，传 `null` 解除，省略的角色保留。其他插件有各自的命名空间。删除字段后，`removedBindings` 列出所属标签下本插件失效的角色与字段 ID，之后读取角色会跳过它。撤回后，以宿主仍保存的映射为准；期间重新指派的角色不会被插件快照覆盖。使用同一旧标签的表共享该标签的角色约定。

## 结构化记录的读取

行窗口与 `read row` 保留 `cells` 中的结构化值，`presentation` 为请求到的非空结构化格附上显示文字和排序键。关系和图片没有单值排序键。执行者的键是种类与身份，周期的键是宿主按时间表和当地时区算出的 `nextAt`。当前 SQLite 窗口还不支持按结构化列分页排序。周期的合法性、项目资产归属、Agent 登记和关系目标标签都在宿主写入时核验。

关系通过 `readTargets` 显示当前状态，目标进入回收站时保留身份并显示“已移入回收站”。小表引用的缓存键包含可见关系状态。`read backlinks TABLE [ROW]` 使用记录端口的 `readBacklinks` 查当前项目可见的来源记录，省略行 ID 时查询表文档。整列改型使用字段端口的真实预览；结构化值转文字保留 JSON，文字转结构化值的清空数量在确认前交付。

[结构化列 SQLite 业务测试](../__tests__/baseStructuredColumns.sqlite.integration.test.ts)通过字段端口创建列，并将真实标签、记录窗口、语义值写入与引用反查装配到测试上下文。在项目内写行、查反向引用、读取小表和预览改型使用同一份数据。测试与磁盘插件使用同一记录门面。

## 每格来源

`read row` 和 `read rows` 在 `sources` 中按投影字段 ID 返回当前来源。值、版本和来源取自同一 SQLite 读事务；未写过或没有可读来源时为 `null`。`user` 表示人，`run` 携带宿主绑定的 `runId`，`generation` 携带批次、模型和输入、设置版本。清格也可能有来源。相同值由另一个执行者写入时，来源可以改变而内容版本保持原值。

外部 CLI 调用的工具回执同时给出 `run_id` 和命令 `argv`，可以与格子的 `runId` 对照。一个 Agent 运行里可以有多次工具调用。按格区分具体 Agent 或命令，需要宿主提供与该次写入关联、按项目裁剪的执行者和工具调用身份。行的回收、恢复与字段写入由宿主账本登记。

## 任务行与审核

`status` 角色绑定到带类别的单选列后，任务命令按选项类别识别待办、进行中、待审核、完成和取消。每个目标类别选用该列排序中的第一个选项。可选角色 `assignee` 用执行者，`inputs`、`outputs`、`prerequisites` 用关系，`due` 用日期，`priority` 用单选，`instructions` 用文本。删掉状态角色后，行和值保留，表退出任务查询。旧表需要能唯一确定其角色所属的标签。

Agent 用 `write add` 或 `write batch` 登记。任务命令以行 ID、内容版本和宿主交付的对话身份工作。`task next` 先看指派，接着按优先选项的排列、到期日和行 ID 定序。前置必须是活动、已完成的任务；另一条进行中任务已占用的产出文档会挡住领取。`task mine` 返回当前领取对话和最后活动时间；经过一段时间不会自动释放任务。`task waiting` 按当前项目列出待审核行，以及带退回活动且交给人的待办行。

领取与交付按表、对话和幂等键保存原回执。领取回执带依据、产出和最近退回意见；提交保存交付说明，供人审核时读取。SQLite 集成用例通过宿主语义层写入真实系统领取者，三份同版本请求只成功一份。生产装配仍只接合同已公开的能力。

本地 Renderer 可通过 `base:tasks` 读取项目待处理项、发出通过或退回命令。审核会把行改到完成或待办，保留指派。退回意见、版本和幂等回执在同一笔事务里保存。Agent CLI 的审核请求返回 `human_review_required`。当前记录端口可以读取系统领取者和活动时间；需要同时更新领取者与状态时，命令返回 `claim_port_unavailable`。运行身份尚未包含具名 Agent 的稳定 ID，定向给具名 Agent 的行会排除在其候选之外。

命令入口、错误处置和随包技能见 [CLI 帮助](./src/cli/features/usage/baseCliUsage.ts) 和 [任务技能](./resources/skills/base-tasks/SKILL.md)。
