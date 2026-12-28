# @linnya/plugin-host-contract

本包的生产入口是 Linnya Host 与插件包之间的**纯类型公开合同**。Backend 插件、Renderer 插件和 Host SDK facade 依赖同一组窄接口。记录的内存实现与合同测试有各自的测试入口，见下文的「测试运行态」。

Backend 的 `adoptedHostDataRuntime` 只给接管 Host 既有表的官方插件（目前只有知识库）借用工作区连接的 prepare/transaction 和产品映射的数据目录；连接覆盖整个工作区库，插件只能读写 manifest `ownedTables` 声明的表，运行时不按表拦截，新插件需要独立存储时不要用它。它不提供 exec、close 或任意路径。`vectorRuntime` 只创建产品已装配的本地向量进程，暴露按需就绪与停止，不开放 binary、端口或环境；目前同样只向知识库开放。两者的准入都沿 App 已准入的官方来源判定，不依赖插件自报 ID 或 builtin。`modelConfiguration` 仅返回当前实际消费的默认 OCR 角色和显示名；Host 不发布功能默认模型，用户显式用途选择由请求冻结，不把它混同于默认 capability，也不输出目录或凭据。

`documentImageAsset` 与 `documentSvgAsset` 的工厂可选传 `storage.appDataRoot`：库里只存相对数据根的地址，没有宿主路径事实的独立进程（例如只读打开另一套库的独立 CLI）要按它打开的库给出数据根，不能沿用当前进程的；App 内调用省略，按库共享的缓存只服务省略的情况。

记录端口的单元格来源接受生成依据与自动化来源。后者记录规则、来源和批次标识，保留写入时的来源名，供历史展示。用户、运行与写入时间由宿主绑定。

## 1. 边界

本包拥有：

- 插件注册时必须实现的 backend/renderer contribution 类型。
- Host 向插件暴露的窄 port。
- 插件生命周期、Workspace 文档类型、工具 UI、引用、命令和 IPC 的跨包接口。

本包不拥有：

- Linnkit Runtime facts、Graph、Agent context 或 tool lifecycle。
- Linnya Conversation timeline message 和 UI read model。
- Workspace、Slides、Sheet 等具体业务模型。
- Vue store、数据库、网络请求或插件实现。

插件工具可以通过本包引用 Linnkit 的通用工具合同（包括流式生命周期 policy），但合同 owner
仍然是 Linnkit；本包只提供 Host 与插件之间的类型门面，不增加工具名、UI 或产品领域语义。

`backend/toolRuntime` 的注册子运行接口保留 Host 已接纳的 `judgeToolOutput`，调用标签由 Host 依据既有 subrun/source/父工具身份接线；取消与实际执行仍走原 child invoker。来源正文的动态边界函数也只重用 Host 原规则。
`backend/citationSourceRuntime` 为来源生产者提供 allocator、offset、稳定来源身份及正文捕获。claim WeakMap、会话范围、EvidenceStore、bundle 和路径始终留在 Host；捕获只接受本次实际展示的来源事实，不把历史引用身份变成当前资料的读取授权。

需要运行时校验的跨边界 DTO 应由 `@app/schemas` 提供 Zod schema；本包引用该 DTO，不复制近似 shape。

## 2. 公开入口

- `@linnya/plugin-host-contract/backend`：backend contribution 与 Host runtime port。Workspace 同步 SQLite 连接的事务支持 immediate 写入及 deferred 快照读取；同一次多步读取需在一个回调内完成。
- `@linnya/plugin-host-contract/renderer`：renderer contribution 与 UI-side port。
- `@linnya/plugin-host-contract/renderer/settingsContribution`：设置页注册合同。`headerMode` 默认由壳层显示标题，页面需要自带标题和操作区时显式声明 `page`；导航标题仍由原有 `title` / `titleMessageKey` 决定。`group` 可选 `agents`，放与 Agent 本身有关的页面。
- `@linnya/plugin-host-contract/renderer/localization`：插件可见的本地化类型门面；真实 registry、store 与解析运行时由
  [Renderer 本地化](../../apps/renderer/app/localization/README.md)拥有。
- `@linnya/plugin-host-contract/renderer/executionPresentation`：Host 工具活动指示器的组件合同；插件通过 `@plugin/renderer/executionPresentation` 使用运行实现，可选择扫光、呼吸或静态文字。执行态、动画实现与标题/正文的动画归属均由 Host 持有，插件不复制判断或 keyframes。
- `@linnya/plugin-host-contract/renderer/perfObservability`：Renderer 统一性能观测与预算合同。插件可在各自包内通过 `RendererPluginContribution.performanceBudgets` 声明本插件的预算（每项 `owner` 必须为 `plugin.<meta.id>`），运行期通过 `@plugin/renderer/perfObservability` 向宿主的开发/探针收集口上报采样或 `performance.mark/measure`（命名统一为 `linnya:plugin.<pluginId>:<step>`）。正式版关闭采集，不做调度、自动降级或远程上报；实现与命名规范见 [Renderer 统一性能观测层](../../apps/renderer/shared/observability/README.md)。
- `backend/childRunDelivery`：供已授权插件 CLI 读取当前会话中正式 subagent 交付、生命周期和当前项目 Markdown 版本观察；只读，不接受自报运行结果，不开放数据库表或任意历史。
- `backend/colorPalette`：从内存图片 bytes 或指定颜色给出多套配色，插件选定一套时用 `useColorPalette` 记下，并按同一标准检查自写配色。`suggestColorPalettes` 与 `useColorPalette` 带插件的工作区数据库连接：建议对本工作区最近用过的组合降权，选用记录与 `linnya palette use` 是同一份。DTO 与错误码来自 `@app/schemas/color-palette`；解码由 Host 负责，路径和资产归插件。
- `backend/semanticTags`：工作区标签（语义层 #标签）的只读投影：列出现有标签、按 ID 读当前名称（已合并的跟到合并目标，已删除的不返回）、按 ID 或名称解析（与语义层同一套名称归一化，找不到时给出相近名称）。插件可以在自己的内容里存标签 ID，名称每次经这里读；新建、改名、合并、删除只走 Host 的标签入口，不开放写。无 App 装配依赖，独立 CLI 的只读连接也可使用。
- `backend/runInputQuote`：供已授权插件 CLI 匹配当前 root 原接纳输入中的短引语，返回 Host 生成的事件身份和文本 hash；不检索历史，不接纳 child 委派，不认证人类身份、现实事实或执行授权。实现与生命周期见 App Host 的 run-input-provenance owner。
- `renderer/workspaceRuntime` 的 `showWorkspaceNotification` 与宿主共用[全局通知区](../../apps/renderer/app/notification/README.md)。传本地化文字、类型和可选的 `WorkspaceNotificationOptions`。第三参不再接受毫秒数。`action` 提供按钮文字 `label` 和回调 `onClick`，点击先关闭再执行。仅需用户处理的报错（例如未保存的草稿）设置 `persistent`，其他通知由宿主按类型计时。插件不自行定位、绘制通知或管理计时。
- 有明确恢复路径的报错提供 `recoveryKey` 即可常驻，重试失败更新同一条，成功后用 `hideWorkspaceNotification` 按键撤回。文档保存用 `documentSaveNotificationKey`，项目关联用 `projectAssociationNotificationKey`，跨入口共用。插件自己的操作以插件名、操作和目标 ID 取键。宿主自动处理文件生命周期保存成功，绕过文件生命周期的保存需由调用方在成功后撤回。
- `renderer/workspaceRuntime` 的 `WorkspaceTreeDragTypes`：宿主文件树拖出条目时写进 DataTransfer 的类型名（条目 id，以及只在拖文件夹时出现的文件夹标记），取值是字面量类型。常量由 Host workspace 定义并用 `satisfies` 对齐，插件经 `@plugin/renderer/workspaceRuntime` 的 `WORKSPACE_TREE_DRAG_TYPES` 读取，不自己写字面量；任一边改名都会在类型检查时报错。节点类型标记只供宿主文件树内部判断落点，不在合同里。
- `renderer/workspaceRuntime` 的建文档、列文件夹与删文档：`createWorkspaceDocument` 可带 `markdown` 初始正文（只限 Markdown 文档，宿主解析后与节点同一事务落库，其他类型带正文整次失败），`nameConflict: 'reject'` 让同一文件夹重名时不建、返回可直接显示的重名说明，缺省仍自动加序号；`listWorkspaceFolders({projectId,documentId})` 返回项目全部文件夹和该文档所在文件夹，供“保存到哪里”一类选择；`deleteWorkspaceDocument` 与侧栏删除同一条路径，界面上没有恢复入口，插件调用前要像侧栏一样让用户确认，或只删自己刚建、用户还没见过的文档。失败的 `userMessage.fallback` 已按当前语言填好。
- 包根：仅用于确实同时适用于两端的类型聚合；业务代码优先使用明确子入口。

### 桌面本机文件链接

声明 `localFileLinks` 且经 Host 准入的 Renderer 在激活后从 `@plugin/renderer/localFileLinks` 取
`getLocalFileLinks(pluginId)`。能力缺席时返回 undefined，停用时旧引用失效。类型见
[LocalFileLinksPort](./renderer/localFileLinks.ts)，回执见 [Schemas](../schemas/src/local-file-links.ts)。

- 点击或键盘激活时同步调用 pick、confirmPaths、open 或 reveal。选择文件和文件夹分开。选中、拖入、粘贴的磁盘文件和经系统确认的地址可授权当前插件在本机查询和打开。目录只授权自身。
- 挂载接收区时调用 bindTransferTarget，卸载时清理。仅在原始 drop / paste 处理期间调用 takeTransfer。no_disk_items 或 no_disk_path 表示缺少本机路径，可改用拖入或选择。纯文本路径由调用者转成规范地址后交 confirmPaths。
- `confirmPaths` 只确认本机路径，不检查文件是否存在。原生框只列去重后的新增地址，全部已授权时直接返回。`processed.accepted` 包含本批已授权和新同意的地址，不能据此判断文件可用。选取、拖入和粘贴磁盘文件会当场绑定真实目标。
- `queryAuthorizations` 按输入顺序返回 `bound`（已绑定）、`unbound`（已同意未绑定）或 `unauthorized`（未授权）。统计待确认数只数最后一种。该操作只读本机内存记录，不访问文件系统，不需要手势。它和 `confirmPaths` 每批最多 10,000 项，超出返回 `limit_exceeded`。
- `query` 按输入顺序返回逐项状态。选择、拖入、粘贴与状态查询每批最多 128 项。仅查询可见范围，切回应用用 `refresh`。已同意的地址即使文件缺失、卷未连接、访问受限或超时也会取得实际状态，恢复后可以再查。
- 首次查询、打开或定位时，Host 只检查路径末段本身是否为符号链接。这样云盘入口等上级目录可以是链接，系统还原文件名大小写也不影响绑定。末段是符号链接时保留 `unbound`，已绑定目标改指时保留 `bound`。两种情况都返回 `unreachable/target_changed`，应提示用户通过 `pick` 重新选择。只有 `needs_authorization` 才提示用户调用 `confirmPaths`。
- `ready.openMode.state` 为 `direct` 或 `reveal_only`，后者的 `reason` 为 `executable` 或 `unsupported_open_type`。预判只依据类型和名称。`open` 会重新检查目标、文件头和系统关联，仍可能只允许定位。定位需用户再次激活 `reveal`。`dispatched` 只代表已提交给系统。
- 文件地址按已有 `file_links` 存储，授权只在本机 profile 生效。受管数据和 profile 内的目标统一拒绝。授权与状态查询均不授予文件内容读取、写入或目录枚举能力。

### 系统窗口粘贴

`@plugin/renderer/windowPaste` 的 `triggerPaste()` 请求 Host 在应用主窗口的焦点元素上触发一次真实粘贴，
返回 [WindowPasteResult](../schemas/src/window-paste.ts)。接口不读取也不返回剪贴板内容，粘贴内容只由焦点元素的
paste 事件处理。只有主窗口主框架且窗口在前台时才接受请求；非主窗口请求、后台窗口和通信失败分别返回明确失败。
Renderer 不放行 `clipboard-read`，插件需要按钮或菜单主动发起粘贴时使用此门面，不直接接触 Preload。

### 项目内的记录存储

`@plugin/backend/semanticRecords` 提供 `createSemanticRecordPort(database, projectId)`。文档类型通过 `readRecordTagIds` 声明容器能力，在新行创建时提供标签。可部分完成的导入调用 `writeSemanticRecordChunks`，失败回执另带之前已提交的行数。 按身份定位和对指定行排序遵守同一记录查询合同。窗口来源可以一次读取某个容器的所选行与字段。
桌面请求的取消信号绑定本次调用，已接纳并提供独立查询入口的任务可使用 Renderer 会话信号。
`@plugin/renderer/workspaceNavigation` 提供受检外链打开，`@plugin/renderer/imageAssetSource` 将受管图片身份映射为桌面地址。

记录端口的 `subscribe` 用 `null` 监听当前项目，传容器 ID 则只接收该容器的变化。每次提交后异步交付一次，事件含项目 ID、各容器去重的行 ID 和工作区定义变化标志。移动、回收、恢复、清空或单个容器一次超过 100 行时，`rowIds` 为 `null`，调用方重取窗口。定义变化也会送达容器订阅。关闭页面时调用返回的取消函数。订阅范围是当前 Host 连接的存续期。

文档类型声明 `ownsRecordTag` 后，插件可用项目记录端口的 `readOwnedTagId(documentId)` 取得 Host 随节点创建的标签，并在该标签上建第一列。记录自动带上专属标签和 `readRecordTagIds` 提供的其他标签。复制钩子通过 Workspace 的节点创建入口建立请求指定名称、父目录和类型的目标文档，Host 在同一事务中分配新字段、复制默认值、绑定和活动行。目标节点建好后，复制钩子用 `readCopiedFieldIds(destinationDocumentId)` 读取本次复制的旧字段 ID 到新字段 ID 映射，再按映射保存插件自己的筛选、排序、分组和列布局。节点和插件内容应在钩子的同一写事务内提交。

`duplicateField({containerId, tagId, fieldId, name, allowSimilar?})` 在容器标签中新建独立字段，返回新字段 ID。复制所有带该标签的活动行的已存值，选项 ID 按原顺序映射，关系与资产保留稳定目标；来源和时刻由当前执行上下文登记。系统写入的字段（`generated` 为 `sequence`、`created_time`、`modified_time`、`modified_by`）只能建在容器的专属标签上，值由 Host 写，端口的写入和清空都会拒绝。副本是同种字段，不照抄值：创建时间、修改时间和修改人按各行自己的历史重新补值；自动编号不复制号码，按容器里的手动行序（含回收站里的行）从 1 重编，之后新增的行在两列各取下一个号。定义与行值在同一写事务内提交，宿主可以加入调用方已有事务。精确重名始终拒绝，名称只与来源相似时无需确认。

`readCellSource` 的 `writtenAt` 是 Host 在写格事务内记录的 Unix 毫秒；旧来源可省略。调用者只能提交生成依据，同值重新写入可以更新来源和时间，内容版本保持原值；幂等重放保留原时刻。

`SemanticRecordPort` 由 Host 绑定项目和执行者。记录的字段以稳定 ID 寻址，领取对话和最后活动时间由 Host 维护。记录可以引用同项目的记录或文档，正向读取保留目标顺序，反查返回活动来源的记录与字段。目标进回收站时保留边，读到 `in_trash`，恢复后重新显示为活动目标。存储值、端口与全部结果类型见[记录合同](./backend/semanticRecords.ts)。

`@plugin/backend/semanticFields` 的 `createSemanticFieldPort` 接受当前连接、项目 ID 与标签 ID。插件可列出该标签的字段，创建、改名、软删除字段，以及编辑单选和多选的选项。文档专属标签的新字段和副本字段使用局部名称，不同专属标签可以各建“状态”。本标签已有同名字段时返回 `name_conflict`，有相近名称时返回 `similar_name`，后者可经确认传 `allowSimilar`。普通标签及旧全局字段沿用工作区名称。字段 ID 在工作区唯一，显式复用一个 ID 的对象共享其定义。省略选项的类别或色相会保留已有设置，传 `null` 清除。见[字段管理合同](./backend/semanticFields.ts)。 `findAvailableCreateName` 按候选顺序查找通过新建字段名称校验的名称，适用于表单默认值。查询与创建共用命名范围，创建仍以提交时的状态为准。

整列改型先调用 `previewType`。`affected` 包含全部已填对象，`cleared` 包含转换失败与转为空的对象。样例仅来自当前项目中字段可见的活动对象，每类最多五个。确认时交回预览的定义水位与影响摘要。`preview_stale` 要求重新预览。成功返回的批次 ID 用于整批撤回，后来的编辑按语义层既有差量规则处理。新建字段与追加到标签共用事务，沿用定义新建入口的语义。

数字改为文字时，可在 `previewType` 与 `confirmType` 或 `withTypeConfirmation` 的 `numberToText` 参数传入相同的 `SemanticNumberToText` 纯函数。它只接收数字，按发起方规则转换工作区内该字段的全部已填值和标签默认值。样例的 `to` 展示转换结果，确认时逐格复核整列结果。省略时沿用普通数字写法。函数在执行字段操作的线程中创建，不随预览回执传输。

`@plugin/backend/semanticFields` 的 `createRecordUniquePort` 按数据库、项目和容器打开。`list` 返回开启唯一约束的字段 ID，`set` 接受标签 ID、字段 ID 和带 `ignoreCase` 的规则，传 `null` 解除，返回是否改变。`lookup` 按输入顺序返回比较键和占用记录的 ID 与修订，空值返回 `null`。启用时重复报 `duplicate_values`，不支持的存储报 `unique_unsupported`。记录写入与恢复冲突返回 `unique_conflict`，带 `id`、`fieldId`、`conflictId`。见[记录唯一约束](../../src/domains/semantic-layer/README.md#记录唯一约束)。

字段端口支持八种基础存储及对象引用、资产引用、执行者、周期。创建对象引用字段可以指定目标标签。改型到对象引用时，`confirmType` 与 `withTypeConfirmation` 的最后一个参数 `targetTagId` 指定目标标签，校验与新建相同：必须是活动标签，其他目标类型传了就返回 `invalid_definition`。省略时不限目标，与原有调用一致。目标不影响值的转换，预览不需要它；撤回改型会恢复改型前的目标。改型到结构存储时，已填的异类值计入预览的清空数；结构值转文本保留完整 JSON。标签可按插件命名空间读写角色与字段 ID 的绑定。字段创建者及按稳定选项 ID 查询的创建者来自宿主上下文，旧定义可能没有记录。

- 窗口限定一个活动容器，支持手动顺序或一至三个标量字段排序、按字段投影和双向翻页。每列的空值在升降序均排最后，全列并列时按行位置和 ID 升序。总数和从零开始的行定位各自带读取水位。定位命中后用 `at` 读取包含该行的一窗。游标绑定项目、查询、排序及数据、字段定义、容器顺序水位。收到 `repaginate` 时丢弃该查询的旧锚点，重新取窗。
- `where` 接受原来的条件数组（全满足），或 `all`、`any` 组合，根下最多再放一层条件组。文本和网址可比较、查子串；数字和日期可比较、查闭区间；`checked` 查是否勾选，未勾选包括未填；`equals(false)` 只匹配显式保存的 `false`；选项用稳定 ID 列表匹配任一或都没有；关系用目标种类和 ID、执行者用身份匹配。空格可以显式筛选。不可见字段不命中筛选。
- `groups` 按标量字段或多选字段返回键与数量。多选行可进入多个组。把返回的键和字段 ID 放进 `group` 即可在组内取窗、查找或定位。`find` 在指定文本、网址字段中查子串，返回当前显示顺序中从零起算的行号，同一行只交付一次。下一页的 `fromIndex` 是上次最后一个行号加一；比较响应水位，水位变动后从头查。
- 创建由存储分配记录 ID，期望版本为 0。创建和移动接收非空、按二进制顺序比较的位置键，同键用 ID 定序。移动只更新容器顺序水位。回收与恢复各推进一次内容版本，保留原位置、字段值、关系、领取者和来源。普通窗口和计数只含活动行。遇到 `revision_conflict` 时直接用 `read(id)` 取得当前版本和全部可见值，再按新版本提交合并后的编辑。行离开当前筛选、移动或被单独回收后仍可按 ID 读取；容器不可访问或行已清空时返回 `null`。
- 单写和 1–500 项的原子批共用变更类型。取得写锁后先重验整份请求的断言，再逐项按期望版本执行。计数与窗口共用筛选和分组条件，省略容器时覆盖已绑定的项目。断言失败返回从零开始的断言序号和实际版本或行数，批内失败另带变更序号。同一幂等键重送同一命令及负载返回原回执，包括业务拒绝。换负载返回 `idempotency_conflict`。
- `readCaller()` 返回本次 Host 调用的运行、对话和具名 Agent 身份，无对应身份时相应 ID 为 `null`。用 `claim` 和 `release` 带行 ID 和期望版本提交，领取者取当前对话。缺对话返回 `caller_unavailable`，占用者为其他对话时返回 `claimed_by_other` 和当前版本。相同状态和当前版本可重复提交，只有归属改变才占一个版本。插件可在同连接的写事务里一起提交字段值、领取和自己的回执。
- 删除对话收尾时，文档类型的可选 `readRecordClaimReleasePatch` 同步读取本容器的业务信息和该行当前字段，返回随收回一起写入的字段值。只读取插件自己的数据，不自行提交。没有关联字段的类型可省略此钩子。Host 按实际领取选择行并验证写入，包含回收中的记录，不需要界面授权，也不给已删除的对话发通知。
- 用户点击或按键时用 `invokeRendererPluginClaimRevocation` 调用插件 handler。每个目标指定项目、记录 ID、期望版本，以及可选的 `notice` 和 `stopActiveRun`。批量确认可以传目标数组，每条记录只授权一次。handler 用原始事件调用当前项目的 `revokeClaim(event, change)`，交回行 ID、同一期望版本、同一通知与停答选项、`cells` 和必填的 `summary`。插件后端按写入时的记录生成摘要，提供本插件文案表的键和参数。缺省名称可用一层文案键引用，随界面语言解析。只收回时传空格子集合。`notice` 去除首尾空白后须为 1–500 个 UTF-16 代码单元。省略时由 Host 生成给模型的通用正文，插件仍须提供摘要。`stopActiveRun` 省略等同于 `false`。
- Host 在同一事务内清除领取者与活动时间、写格子、登记用户收回的操作明细，并为原对话保存通知，内容版本前进一次。插件可用同一连接的外层事务提交多条收回和业务回执，回滚会一并撤销通知。`stopActiveRun: true` 会在写入成功后等待当时的执行中前台根运行完成取消屏障，通知在该对话下一次回复起点随初始断点提交。没有执行中前台根运行时，停答选项无作用。原对话已删除时仍可收回领取。旧版本返回 `revision_conflict`，当前版本无人领取返回 `not_claimed`。普通插件 IPC、命令、工具、后台调用和重复消费同一记录授权均返回 `user_interface_required`。通知的送达点见 [对话生命周期](../../docs/conversation-platform/08-lifecycle.md#381-领取结束通知)。
- 被收回的对话继续写或释放时收到 `claim_revoked` 和当前版本，重新点读也一样。应停止本次提交；要开始新的领取，显式用当前版本再 `claim`。已提交的格子值和来源保留。带意图键重放之前已经结算的命令，仍会收到原回执。
- 成功领取时，`lastActivityAt` 记下领取时刻。此后，领取对话对活动行提交写入或再次显式领取时，距上次更新满 60 秒才刷新时间。其他对话写入保留该时间。所有读取都只返回已存状态，包括点读、窗口、计数、定位、查找、分组、关系、格来源及收到订阅通知后的重读。释放会清空领取者和活动时间。
- 每格只保留当前来源。改值和来源同提交，值相同而来源改变时保留行版本。普通写入由调用上下文记为人或运行，有工具调用编号时一并保留，生成写入可附批次、设置版本、输入版本和模型 ID。来源按 UTF-8 JSON 限为 4 KiB。
- `readHistory(id, { limit, before? })` 倒序交回一行的改动记录：新建、改格子、收回领取、回收和恢复，每条带执行者（人、运行、子运行、插件或外部执行者及其对话和 Agent）、改动的字段 ID 和逐字段改前改后值。移动只改行序、领取不改值，都不列出。改前改后值来自对象版本快照，Host 每行只留最近 50 版；更早条目的 `changes` 为 `null`，只知道改了哪些字段。`nextBefore` 非空时用它作 `before` 继续往旧翻。
- `readValuesChangedAt(ids, fieldId?, lastActor?)` 批量交回各行最后一次改值的时刻，只算新建、改格子和收回领取时写入的格子。指定字段时只看该字段的实际变值，同值重写只更新来源。指定 `lastActor` 时先确定最后一笔再核对执行者，不能用该人的旧操作冒充最后一次改值。回收、恢复、移动和领取不算“改过”，没有匹配改动的行不在结果里。

插件不得 deep import 其它插件、Host 内部实现或本包未导出的文件。`src/plugin-sdk/` 是带行为的 Host facade，不是第二份合同 owner；它必须从本包导入类型。

`backend/documentParsingRuntime` 提供整份解析、PDF 页数和指定页解析；调用方冻结模型、素材与任务临时目录，
并显式注入文字生成/OCR 窄端口。`backend/worker/documentParsingRuntime` 使用同一合同与实现，但必须内联到 Worker，
不能依赖主线程模块加载 hook。该门面按需加载通用 parser，不接触模型目录、凭据、知识库状态或存储。
原文/索引写入仍归消费方，取消贯穿推理和页调度，不表示上游已受理任务被撤销。详见 [解析 owner](../../src/features/parsers/README.md)。

## 3. Workspace 文档读取

`backend/documentHistory.readDocumentSourceKey` 在当前连接同步读取项目内文档的正文来源版本，可在提交时与业务回执一起保存。Markdown 沿用文件写入的来源键，包含待处理修订。其他类型使用已启用文档钩子的 VFS `metadata.sourceKey`。目标不可用或没有版本时返回 `null`，调用方只比较可读版本。

Workspace runtime 只暴露当前数据库能力，不提供 `isUsingNewDatabase` 新旧切换探测。
Host 在插件 Backend 初始化前完成数据库准入；插件文档操作直接使用已注入的数据库，并继续执行自身启用状态与参数校验。

`DocumentTypeBackendHook.readDocument()` 返回 `DocumentTypeBackendToolReadResult`，其中 `data` 直接使用 `@app/schemas` 的 `WorkspaceDocumentReadData`。

规则：

- 插件选择并构造正式 `blocks | outline | text` presentation。
- 每个 block/outline item 必须提供稳定 ID，禁止让 Renderer 使用数组下标补 key。
- 插件私有展示信息进入 `data.details`，不能扩展顶层公共字段。
- Host 与 Renderer 不解析 observation 来恢复 presentation。
- 插件 renderer 不再注册第二套 Workspace read presentation mapper。

Renderer 文档保存 handler 拥有本类型的 dirty 状态：只在确认当前草稿全部落库后清除。Host 不根据 handler 返回成功无条件清除 dirty；保存期间的新输入必须继续保持 dirty，导航离开前再次确认已落库。合同见 [`renderer/workspaceRuntime.ts`](./renderer/workspaceRuntime.ts)。

`ApplicationSurfaceContribution` 是产品组合根授信的固定应用表面，不接纳任意路由。标题、图标、页面、
可选项目关联/全局弹层属于贡献；scene 与入口位置、启停和返回属于 Host。`prepare(signal)` 与 `openSource`
在取消后不能回写选择；来源 callback 接收冻结的项目与引用身份，资料解析和项目范围验证由贡献 owner 完成。
磁盘插件自报 `builtin` 不能获得应用槽位，详见 [Renderer plugin owner](../../apps/renderer/app/plugins/README.md)。

应用表面的跨域能力保持窄接口：`renderer/modelConfiguration` 只读取有效用途模型 ID、单个模型的名称和
变化通知，或打开模型设置、直达嵌入模型的添加表单。`openModelConfiguration` 的可选参数选择“图片生成”、
“知识库检索”或“文件识别”页，不传时打开“对话模型”；不交付目录 store、Provider route 或凭据。`graph_extraction` 由 Host 映射到
正式辅助用途，插件不能传任意 PromptKey。`ModelBindingSlot` 为设置和插件共用的唯一纯类型声明。

`renderer/pluginMultipartUpload` 仅发送 multipart POST。Host 组合根显式登记插件 ID、route 和固定本地
API path，调用方不能传 URL、headers 或认证信息；未登记或停用的插件直接拒绝，停用和 AbortSignal
会关闭进行中的 HTTP 等待。上传进度来自真实 transport；响应保持 unknown，由插件的正式 schema 解码。
管理请求与状态推送继续复用 plugin IPC / push，不因此建立通用 HTTP 代理。

`DocumentActionMenuContext` 的身份来自用户实际操作的文档，不来自另一个当前编辑器。Markdown 的可选
`readMarkdownSnapshot(signal)` 只交付该目标的内容与名称；它不授予其他文档读取或 Editor 访问。
Host 先确认选项归属再委派，插件动作不能吞掉平台导出/历史等未声明选项。

`WorkspaceNavigationPort.openDocumentByNodeType`接受引用持有的持久`nodeType`，Host按已注册owner映射到界面`activeDocumentType`再进入同一正式导航链。旧`openDocument`/`openDocumentTarget`的`type`仍仅表示界面类型，调用方不能把二者混用；未知或停用owner明确拒绝，不能猜测Markdown等默认类型。

`WorkspaceNavigationPort` 的打开动作返回是否真的到达目标。用户在等待期间又点了别处时返回 `false`，插件不再定位、聚焦或提示失败；目标打不开仍然抛错。

## 4. Conversation 扩展

`ConversationAgentChoiceContribution.disabled` 只限制新的菜单选择；贡献仍保留在列表中，
用于显示已有会话的产品 Agent 身份。不可用原因由贡献的本地化 menu / pill / aria 文案说明。
该 UI 标记不授予或撤销运行权限；后端首次接纳由 Agent Registry 声明与 Flow 执行，已有运行
恢复继续使用其原始身份。

插件可以通过窄 contribution 扩展输入附件、引用 provider、workflow、subrun worker 和 tool card，但不能：

- 创建或改写 Conversation timeline message identity。
- 绕过 Conversation event projection 直接写其 store。
- 把插件私有执行状态提升为全局 streaming 状态。
- 用 `Record<string, unknown>`、optional identity 或 fallback key 掩盖正式合同缺失。

Conversation 的产品消息合同由 `@app/schemas` 拥有；具体渲染、虚拟化和滚动规则由 Conversation domain 拥有。

`SubagentTypeContribution` 声明类型、promptKey、说明和固定的父历史继承量，并可限定哪些 Agent 能调用它、它能再委派哪些类型，以及是否继承父环境。材料路径、评审对象和角色任务通过父 Agent 的委派 prompt 交接，不扩张通用工具参数或在本纯类型包中建立业务执行器。

工具卡如需展示工具结果中的图片，必须在 `ToolUiConfig.runtime` 显式声明 `attachments: true`。
Host 只传递已经由 durable `tool_output.attachments` 映射出的 `ToolUiImageAttachmentRef[]`；这不是 Agent
的 `modelInput` selection，也不包含本地路径、claim URI 或 provider payload。工具卡只能展示该事实，不能
重新调用工具读取图片。

动态工具标题只允许通过可选 `ToolUiConfig.titleComponent` 替换标准外壳中的标题正文；图标、标签、折叠和点击仍归 Host。标题组件只接收已解析的 fallback 标题、已 admission 的 presentation、工具 lifecycle，以及该卡在 `runtime` 显式声明的能力，不能读取 Conversation store 或重新解释工具 raw payload。注册后运行态标题视觉由该组件负责，但执行判定必须消费 Host 的统一活动态，不能从工具 loading 推断；Host 在暂停等非执行阶段不显示 header 状态。普通静态标题继续由 presentation projector 提供，不应为样式差异注册组件。

工具可以在 `ToolUiConfig.activity` 声明运行中的活动类别（`search` 查找、`read` 阅读、`edit` 编辑文档、`command` 运行命令、`delegate` 深入研究、`plan` 规划、`image` 生成图片）。字段可选，省略时 Conversation 底部状态行显示通用的“努力工作中”；旧插件无需修改。类别只由工具 owner 声明，Host 不维护工具名到类别的映射，也不从参数或标题推断。`image` 另有一层含义：生成的图片是交付给用户的成果，本轮结束、工作过程折叠成一行时它留在外面。该字段只影响 Conversation 的状态文字与折叠，不改变工具卡渲染、wire 或持久化。

通用类别说不清时，工具可以再声明 `ToolUiConfig.runStatus`：`text` 是这个工具运行时状态行的专用文字（和工具卡标题一样写成延迟本地化文本，文案由插件注册）。设了 `holdUntil` 表示这个工具开始一段要调用很多次工具才做完的工作：本次运行从它开始，状态行一直显示 `text`，模型思考、调用别的工具、写回答时都不换，直到 `holdUntil` 里列出的某个工具（同一 owner 的 uiKey）开始；暂停、等回答、等批准、整理上下文和重试仍优先显示。“开始”指界面上出现这条工具消息：`holdUntil` 里的工具声明了 Linnkit 的 `streaming` 占位（`emitPlaceholder`）时，模型一开始写这个调用就算开始；没声明的要等参数写完。参数很长的结束工具应声明占位，否则模型写参数的那段时间仍显示前一段工作的文字。本包为 `private`，没有独立版本号与 CHANGELOG；这类可选新增按向后兼容处理，消费方随同一提交更新。

工具默认沿用通用错误卡。`retainPresentationOnError` 是可选的 Renderer 布局能力，省略等同 `false`；不改变 wire、SQLite 或工具 API payload，旧插件无需修改。只有显式声明 `ToolUiConfig.layout.retainPresentationOnError` 的卡片，错误态才保留已 admission 的标题与专用内容；标准 `ToolErrorCard` 仍负责错误原因与修复动作。该开关不允许读取原始 payload，也不把错误结果解释为已保存产物。过程卡可继续展示正式子运行索引；单次提交卡可明确本次失败语义。未声明的工具错误展示不变。

需要把外部 owner 的审批/终态事实与具体工具关联时，卡片声明 `runtime.toolIdentity: true`。
Host 仅提供 `{ runId, toolCallId }`，与 `conversationId` 分别声明；不提供整个 message/store，
也不允许工具从命令文本或 message ID 拆解身份。标题与正文接收同一能力；该通用合同不认识 Commands。

工具正文的执行占位统一使用 `ToolActivityIndicator`；插件只传运行中的业务文案与文字效果选择，三类用户状态（暂停、进行中、AI 输出结束）及动画开关由 Host 的 Conversation owner 维护，禁止插件复制动效实现或读取 Conversation store。

插件向用户输入附加持久化数据时只能使用 `messageExtension`，其类型直接别名到 `@app/schemas` 的 `ConversationMessageExtension`：稳定 `namespace` 加纯 JSON `data`。普通 AI invocation 与 subrun invocation 使用同一合同。本包严禁重列该接口，严禁恢复 `messageMetadata/userInputMetadata`，插件也不能把函数、Date、undefined 或 UI 控制状态塞进扩展槽。

插件按需读取历史 subrun trace 时，`HistoricalSubrunTraceKind` 必须直接派生自 Linnkit `SubRunTraceEvent['kind']`。本包只描述 Host 能力形状，不拥有 Runtime kind，禁止重列字符串联合。

## 5. Plugin CLI 与 Hidden Worker

插件的 CLI 仍不能申报外部文件读取。共用权限计划中的 `externalFiles` 读取只供 Host 内建决策卡固定本机文件，命令桥会在插件执行前拒绝该声明。

Plugin CLI 的 execute context 可包含 `conversationId` 和 `projectId`。前者由已授权父 Shell 的冻结身份提供，后者在 internal-data 权限通过后由 App 查询 Conversation 正式归属；插件不能用 argv 自报项目替代。两字段对旧 Host 可缺省，依赖它们的插件必须明确报告接入缺失。它们是上下文，不扩大 CLI access plan 的权限。

申报 `internalDataAccess: write` 的命令另有 `recordDocumentChange`：插件在自己的提交事务里登记改了哪份用户文档，写入 Host 的操作记录。执行者与项目由 Host 绑定，插件只给文档、动作、部分、版本引用与计数；它同步写入 `hostContext` 给的同一个数据库连接，随插件事务提交或回滚。未接入操作记录的宿主不提供，插件照常提交但不登记。

官方内置 backend contribution 可以提供一个 `pluginCli`。它只接收 opaque `argv`、invocation ID 和
conversation root；prepare 阶段只解析参数并返回 access plan，不得接触 DB、coordinator 或 worker。
Host 通过权限门禁后才调用 execute，并传入 `hostContext: unknown` 与 `AbortSignal`。插件必须用窄类型守卫
读取自己的 host context，不能用断言绕过边界。

Plugin CLI bridge v1 的 access plan 固定拒绝 external files、network、GUI 和 local IPC，只允许声明内部
数据访问与 conversation 文件写入。Host 会对磁盘 JavaScript contribution 做严格运行时校验，TypeScript
类型本身不是授权事实。当前 registry 只接受 Host 组合根对编译期已知官方插件显式授信的 contribution；
磁盘插件自己声明的 `meta.builtin=true` 不能建立信任。

Hidden worker 的 `renderingMode` 可选择 `background`（缺省）或 `offscreen`。前者适合排版和计算，不保证 HTML-in-Canvas 有实际像素；需要后台绘制的 provider 显式选择后者。该 data-only 选择沿 Desktop capability 传递，插件不接触 BrowserWindow；目标 DPR 仍由领域请求明确传入。

Hidden worker 的单请求取消是可选能力，但 `cancelChannel` 与 `createCancelPayload` 必须成对声明。支持取消
的 worker 应按 requestId 传播 AbortSignal；不支持的 worker 在 host abort 时只收口本地 pending，不能发送
伪造 channel。插件 draining 必须等 Plugin CLI invocation 退出后再注销 worker。

## 6. 导出 artifact 与 PDF

`@plugin/backend/imageTranscoding` 只定义通用的不透明内存 bytes → JPEG 转码合同。插件必须先在自己的领域内完成页面背景合成，再显式传入 quality、chroma subsampling 和输入像素上限，生成缩略图时可用 `maxWidthPx` 设置输出宽度上限；Host 发现真实透明像素时直接拒绝，不能替插件猜测底色。契约不认识文件路径、asset、Conversation 或具体插件业务。Sharp 与真实解码实现留在 Host。

Renderer 插件通过 `@plugin/renderer/exportArtifact` 请求系统保存框，只取得一次性 target token 和文件名，不能读取本机路径。Backend 插件通过 `@plugin/backend/exportArtifact` 把完整字节或异步字节流提交到该 token；Host 负责 owner、扩展名、MIME、有效期、单次消费和原子发布。

`@plugin/backend/pdfDocumentRuntime` 只接受有序 PNG 页面与物理页面尺寸。插件不能传入 HTML、URL、BrowserWindow 或 Chromium 打印参数；具体业务 renderer 负责生成页面视觉事实，Host 只负责 PDF 封装。

Backend runtime effect 可选实现同步、幂等的 `beginDeactivation`：只停止新工作准入和对外通知，不释放仍被 CLI 使用的资源。Host 在取消 CLI 前执行此阶段，等待 CLI 及其内部持久化收尾后才调用 `deactivate`。直接停止 effect 也先执行此前置阶段；未实现该可选能力的贡献保持原合同。

## 7. 测试运行态

插件 backend 集成测试如需启用状态与 Workspace mutation composition，只能通过
`@plugin/backend/testRuntime` 的 `installPluginHostTestRuntime()` / `resetPluginHostTestRuntime()`
装配。测试不得直接 import Host 的 `pluginRuntimeState`、Workspace publisher registry 或其它全局状态；
生产 contribution 也不得依赖 test runtime。

验证后端推送时，测试可通过 `rendererPush` 传入插件的实际声明和接收函数。调用方指定已安装和已启用的插件 ID。夹具在独立的空注册表中登记被测插件的元数据与推送通道，给已安装的直接依赖登记空贡献，沿用 Host 的依赖、启用状态和通道校验。每个用例结束后调用 `resetPluginHostTestRuntime()` 释放注册表和接收端。

记录的插件测试通过 `@linnya/plugin-host-contract/backend/semanticRecordTestRuntime` 创建独立的内存端口。夹具指定项目、可用文档和容器，可预置已领取的记录；每次创建有独立的数据和回执。用字段管理端口建测试字段后，筛选、选项次序、日期时间和分组均按定义解释。见[测试工厂](./backend/semanticRecordTestRuntime.ts)与[语义层查询规则](../../src/domains/semantic-layer/README.md#查询)。

任何实现都可在 Vitest 中注册 `defineSemanticRecordContract`。每个场景由调用方提供人类写入上下文的端口、同项目两个空容器，字段管理端口，以及二者共用的文本、数字和关系字段 ID。用例只经端口验证分页、冲突、回放、来源和事务结果。运行入口见[共用场景](./backend/__tests__/semanticRecordContract.ts)与[内存实现的接法](./backend/__tests__/semanticRecords.test.ts)。

项目标签窗口 `readProjectSemanticObjectWindow(db, projectId, request)` 可以跨容器分页返回文档与记录。调用者用种类和 ID 识别对象，用返回的修订号写回原记录，收到 `stale_cursor` 时从第一页重新读取。字段端口可在容器专属标签创建由 Host 分配的数字编号，或创建保存有序本机文件地址的 `file_links` 列。完整读写语义见[语义层文档](../../src/domains/semantic-layer/README.md#项目标签窗口)。

字段管理用例通过 `defineSemanticFieldContract` 注册。内存工厂的 `tags` 指定标签与容器的对应关系，`fields(tagId)` 取得字段管理端口，改型后的值可从同一工厂的记录端口读回。见[共用字段场景](./backend/__tests__/semanticFieldContract.ts)。

## 8. 变更纪律

1. 先确认能力是否真的跨 Host 与插件包；只在一个插件内部使用的类型留在插件自身 definitions。
2. 新增字段必须明确 owner、必填性、生命周期与消费者，不能为未来可能性预留死宽度。
3. backend/renderer 两端需要同一运行时 DTO 时，先在 `@app/schemas` 建 schema，再由本包引用类型。
4. 删除或修改合同必须同步全部插件与 Host adapter，不保留旧字段兼容分支。
5. 运行 `pnpm --filter @linnya/plugin-host-contract typecheck`，并验证受影响插件的 typecheck。

禁止 `any`、不安全断言、shape guessing、随机身份、index key 和无业务含义的 fallback。

文本测量端口的 `fontUnits` 是可选的只读字体单位事实，供客户端在相同 shaping 输入下准确投影字号；不携带字体路径、宿主对象或可写文档状态。没有该事实的 provider 不承诺跨字号复用，调用方不能自行从最终宽度推算。

## Workspace 文档投影端口

`backend/workspaceDocumentProjection` 提供活动节点归属查询、按项目/类型列出节点身份，以及文档更新时间写入。Workspace 拥有节点事实，插件只用这些身份查询自有正文表。调用方传入当前连接，更新时间写入加入插件现有事务，不自行提交或提前广播事件。该门面没有 App runtime 依赖，standalone CLI 可直接使用。

`workspaceRuntime.hasWorkspaceNodeTextSnapshot` 与既有保存端口供迁移在同一事务内补齐缺失快照；插件不能直接读写 Host 快照表，也不能用回填覆盖已有快照。没有新增持久化字段或版本迁移。

Composer 的页面命令端口只开放引用增删和 `focusComposerInput()`。聚焦由 app 先显露当前对话区域，再交给 Conversation 注册的输入能力；插件不能取得编辑器实例或操作 Conversation store。输入框关闭时注销能力，多个暂存表面仅由当前可见的输入框接纳聚焦。

`backend/conversationProjection` 只读取正式会话当前项目 ID，不存在或无项目返回 null。它不打开完整 EventStore、不读取消息或 metadata，发送准备等调用方据此重验会话项目，不能借当前界面项目补齐缺失归属。`readProjectConversationTitles` 按项目批量给对话标题，已删除或不在该项目的对话不在结果里，插件不能借此读到别的项目；标题原样返回，界面用它区分同名 Agent 所在的对话。运行状态（是否还在跑、是否在等人）不在这里，后续由宿主单独提供订阅入口。

`renderer/documentReferences` 提供同项目文档候选及当前展示身份：候选按活动节点名称查询，选择后保存稳定 documentId；标题、类型、路径与插件可用状态在查询时读取。越界或已删除目标不返回标题/路径，插件停用单独标记。Editor 的 @ 与文档型插件的选文档界面共用此门面，不各自读取 Workspace 树或增加专用 IPC。

`renderer/documentReferences.previewDocumentDeletionReferences` 返回完整 Workspace 删除范围之外、当前同项目活动来源的引用影响；只提供总数量及有界标题列表，供 Host 的统一删除确认使用。该提示不会建立文件锁或替代稳定节点身份的删除授权。

引用发送准备上下文同时冻结 conversationId 与 projectId。已有会话的归属仍由 Backend 正式会话记录决定；尚未创建会话时，provider 只能使用 Host 冻结的当前项目，不能从引用自带 metadata 猜测。`deduplicationKey` 只用于当前 composer 内同 owner/kind 的重复引用合并，移除或发送后可以重新加入，不写入 Agent 引用正文。

`subscribeWorkspaceMutations` 转发 Workspace 的正式跨进程 mutation stream，回调只接收 `@app/schemas` 的已验证事件，调用方关闭时取消订阅。引用或预览消费者可据稳定 ID 失效派生资源；不建立第二套 Canvas/标签事件总线，也不能用事件正文代替重新读取后的项目范围验证。

`renderer/pluginRuntime` 只读查询插件 `enabled` / `disabled` / `missing` 并订阅变化；App 从既有 enabledPluginsStore 和文档类型 registry 投影，不向插件暴露 store。变化携带卸载前后相关 nodeType，引用消费者只失效相关身份与派生预览；调用方关闭时取消订阅。编译期解析复用 Renderer catalog 的 `@plugin/renderer/*` facade 目录，artifact 仍须同时登记 Host provider、external URL 与协议具名导出。

`DocumentHistoryCapability.restore` 的可选第二个参数为 `recordDocumentChange`，由历史面板请求绑定执行者。插件在真正写入新版本的同一个事务内登记一次，带上恢复前后的版本身份。文档类型 hook 的 `createDocument` / `writeDocument` 参数也可带它，由文件工具绑定执行者，规则相同。

`DocumentVersionSummary.change` 是插件给的这一版改动概要（新建共几页、改了 / 新增哪几页并删了几页、整体改动），相对提交当时的上一版；没有时界面只显示时间。“谁改的”由 Host 从操作记录按版本身份查出，插件不提供。

`DocumentTypeContribution.historyClientSessionId(documentId)` 可在打开历史面板时提供当前文档编辑会话身份。Host 固定该身份并在用户确认恢复时通过通用 `clientSessionId` 字段透传；插件自己拥有会话注册及撤销栈，Core 不解释其格式。未提供回调或返回 null 时省略身份。

迁移数据库的 statement 明确提供同步 `get/all/run`：Host adapter 三项能力始终齐全，迁移可读取旧事实后在调用方迁移事务内写入，不应以可选方法或空查询结果替代合同缺失。

## Renderer IPC 的投递结果

`pluginIpcClient.invokeRendererPluginIpc` 保留 `failureKind`：正式Handler返回的失败为 `application`；调用通道抛出或返回结构无法验证为 `delivery_unknown`。后者不能证明写入没有执行。需要幂等的写用例必须保留原requestId和完整负载，确认前不能生成另一份写意图；DTO仍由调用方的正式schema接纳。`application`描述返回来源，事务是否已写入由业务owner的提交合同保证。

`renderer/documentReferences.readDocumentBacklinks` 以当前 projectId/documentId 读取同项目活动来源，按来源文档分组分页并返回文档数和引用数。它不读取正文、不打开文档、不赋予跨项目访问；标题与节点类型都是当前派生事实。

`DocumentTypeContribution.readonlyPreviewComponent` 是详情档的可选增强，接收 documentId/projectId；预览带封面图时还会收到可选的 cover（挂载前显示的那张图及其像素尺寸），组件可以在自己的画面出来之前先在同一位置显示它，避免换成详情时空白。悬停预览露出后尺寸不再变，组件应接在封面原位、不撑高面板。消费者只在用户进入预览（指针或键盘焦点）或近景时挂载，离开、换目标或插件不可用时卸载；组件必须只读、核对范围并释放资源，不绑定可写 file session。静态封面和摘要仍走统一 DocumentPreview 数据合同，不能为远景卡片批量挂实时组件。

`renderer/documentPreview.mountDocumentPreview({element,documentId,projectId,mode?,widthPx?,blockId?,signal?,onReady?})` 是行内引用、Composer 与 Canvas 共用的 Renderer 本地只读挂载口（first-screen 或 detail），返回 Promise<dispose>。`blockId` 只对 Markdown 正文生效：只预览这一节或这一段，标题写成“文档 › 小节”，块已不在时正文换成一句说明；其他文档类型忽略。Host 在 import 前后核对当前项目，signal 可在 Promise/插件组件加载中取消；旧 disposer 不会移除同容器后来挂载的目标。DOM 和 AbortSignal 不过 IPC，插件不得借此打开可写 surface 或批量挂载远景组件。自己呈现 `readDocumentPreview` 结果的插件，Markdown 正文里的图片用同一门面的 `acquireDocumentPreviewImage({documentId,projectId,source,maxEdgePx,signal?})` 取：预览结果只带图片清单（来源、原始像素尺寸），字节按长边 512/1024/2048 分档另取；返回页面内地址与 `release`，与 Host 预览共用、按引用计数回收，Host 未安装该能力时抛错。Backend 对应 `createDocumentPreviewReader(db).readImage`；提供方合同 `DocumentPreviewCapability` 的 `readImage` 与 `sizeIndependent` 都是可选项。同一门面的 `readDocumentPreviewTypeIcon(nodeType)` 返回与文件树相同的类型图标，Host 未安装时返回 null，由调用方兜底。

### 项目摘要与执行者目录

`backend/projectReadRuntime` 的 `getPluginProjectReadPort()` 支持按 ID 读取项目摘要和列出活动项目。项目的存在性、软删除和字段投影由 Host 的 Projects owner 决定。

插件后端通过 `@plugin/backend/projectReadRuntime` 的 `listProjectAgents(projectId)` 读取活动项目的 Agent 目录。每项只含稳定 ID、显示名和 `assignable`。选择器提交稳定 ID，执行者字段在写入时按最新目录核对可指派性。停用插件撤下其目录项，已保存的执行者值保留原 ID。Agent 定义可登记 `displayName`，也可用 `assignable: false` 关闭新指派。

### 非 Agent 模型推理与受管 Worker

`backend/inferenceRuntime` 是 embedding、reranking、文本生成和文档 OCR 端口的纯类型真源，Host 的原有 domain 入口重导出相同类型。SDK 只暴露执行能力，不开放模型目录、路由、凭据或 Provider 实现。四种请求都必须带用途，由 Host 记用量。文本生成供自带批次和重试的后台任务使用，选择方法见[插件 AI 入口](../../docs/plugins/guides/12-ai-interaction.md#先选择入口)。嵌入请求可携带 `expectedSpaceId`，响应总是包含实际冻结路由的 `spaceId`；名称/密钥变化不影响空间，真正空间变化在请求上游前失败。

`backend/worker/inferenceRuntime` 只桥接当前 Worker 使用的 embedding、文本和 OCR（包含模式查询/进度）；rerank 继续在 Backend 搜索执行。DTO 由 `@app/schemas/plugins/inference-worker` 校验。Worker 只持有任务模型 ID 和素材，Host 组合根为每个任务冻结允许操作/模型/文件，再执行正式端口。PDF 路径必须属于任务输入或任务独占临时目录；不能拿 wire 路径当授权。请求失败只回传错误分类/码/重试事实，不回传配置、凭据或任意错误 cause。

队列只拥有消息和取消生命周期，不识别这些模型操作。取消、Worker 意外退出和队列 shutdown 必须中止并等待该 Worker 的 Host 请求，不能留下已退出任务继续调用模型。此能力不隐含 Plugin CLI 的网络或 Host 推理授权；CLI 仍须经自己的 access plan / invocation gate。

### Worker 执行环境

`backend/workerQueue` 是插件 Backend 使用的受管 Node 队列：只允许已准入 artifact 内的相对 Worker
入口，提供 add/get/list/cancel/shutdown 和 typed lifecycle 订阅；没有 raw Worker、任意环境参数、
QueueManager 或暂停/恢复。任务和推理准入在入队时冻结，查询返回副本，运行态停用后拒绝新任务。
runtime effect 关闭须等待 shutdown；`settled` 才表示线程及全部 Host 推理已停止。

`backend/workerThread` 的 `createPluginWorkerThread(entryPath, {name?})` 给需要自己管线程的插件（常驻复用的计算线程、
单线程构建器）创建一个 Node 线程。Host 只做一件事：线程的 stdout/stderr 接到诊断流。App Server 的 stdout 是控制协议，
线程或其依赖打印一行就会让整个后台退出。线程何时创建、复用、终止仍归插件，Host 不托管、不做路径准入或环境裁剪；
返回值只开放消息、`message`/`error`/`exit` 监听、`ref`/`unref` 与 `terminate`。插件 Backend 不能自己从
`node:worker_threads` 取 `Worker`（ESLint 拦截，测试除外），任务队列形态仍用 `backend/workerQueue`。

`backend/worker/databaseRuntime` 只打开 Host 冻结的工作区连接，交付 prepare/transaction/close。
版本检查与 pragma 复用 Host connection-only opener，不自行迁移或运行插件 lifecycle；表的 ownedTables
规则仍是可信 owner 边界，不声称 SQL 沙箱。Host 环境仅保留 OS 执行所需字段，不把凭据复制进线程。

`backend/worker/*` 是 Worker isolate 的合同，不属于主线程 Backend artifact 的运行时模块表。
`@plugin/backend/worker/inferenceRuntime` 与 `worker/databaseRuntime` 必须内联进 Worker bundle；
统一 alias 入口为 `scripts/build/plugin-worker-sdk.mjs`，前者只使用 parentPort 消息通道和正式 DTO，后者使用纯 SQLite opener。
Worker 不继承主线程临时安装的 Module._load 解析器，不能将此入口 external 后期待主线程替它解析。
`worker/requests` 只有类型，Host 的 handler 实现不通过此路径交给插件。
真实线程与 bundle 依赖验收见 Host inference worker bridge 集成测试；目录/凭据实现不得进入该客户端产物。

`backend/loggingRuntime` 只提供既有 Logger 的四个写入方法；Worker 必须使用内联 `backend/worker/loggingRuntime`，自动经既有诊断 envelope 转发。插件不能设置级别、文件或 sink。详见 [诊断日志 owner](../../src/shared/logging/README.md)。

`backend/inferenceFailures` 只重导 Host 原 EmbeddingFailure/RerankingFailure 类，不带 Provider 或目录实现。跨 Worker 依旧先走现有结构化错误消息再在本 isolate 重建，不能直接传递异常 prototype。PDF 页数限制函数由 documentParsingRuntime 薄重导原 OCR owner。

### 界面发起的生成

生成、继续和失败项重试按钮通过 `invokeRendererPluginGeneration` 进入已登记的插件 handler。后端把本次事件、项目、同一种类的项和写回函数交给 `submitPluginGeneration`。单项就是长度为一的批次。Host 持有确认内容，每次确认只启动该次冻结的项。普通插件 IPC、命令、Worker 和后台任务不能发起确认。

文字请求可带整批共用的 `instructions`，由插件写固定说明，且不能是空白。Host 在每项的 `prompt` 前加一条 `system` 消息，用户写的要求仍留在 `prompt` 里，两者不混；省略时只发送用户消息。

插件持有返回的进程内句柄。用户点停止时调用 `batch.stop()`，批次进入 `stopping`，立即停止派发。已经派发的项继续等模型返回和写回，`progress().inFlightCount` 是这两步还没结算的项数。写回成功记 `completed`，失败保留 `failed` 和原因。所有在途项结算后进入 `stopped`，`settled()` 随之完成。

停止时从未派发的项在 `progress().items` 中标为 `not_started`。用户点继续时传新的界面事件给同一句柄的 `resume(event)`，Host 只为这些项显示确认并执行。`retry(event, failedItemIds)` 只接受失败项；一次重试在派发前被手动停止，该项仍保留先前的失败原因。每项回调中的 `modelId` 是 Host 实际执行所用的模型 ID。写回函数应按项 ID 幂等；写回失败的重试沿用原产物和模型 ID。

插件停用或关闭时调用 `batch.abort()` 再等待 `settled()`。宿主撤销执行作用域、连续失败触发中止及显式取消单项都会取消相应的在途调用；已开始的写回等待提交。`generation/testRuntime` 提供可注入假执行端的内存宿主，`generationContract` 提供可复用的业务场景。

### 项目概览页与项目模板

Renderer 的 `projectOverviewPage` 可声明一个项目概览页。页 ID 归登记插件，标题使用插件文案键。Host 按登记顺序追加页签，页面接收项目 ID 和限于本插件频道的调用门面。可选的计数入口按项目读取数字并通知 Host 重读，撤销订阅发生在项目切换或插件停用时。

Backend 的 `projectTemplates` 声明插件内稳定的模板 ID、名称和说明的文案键、可选文本图标以及初始化入口。Host 仅列出启用插件的模板，并在项目创建提交后交付项目 ID 和选中的模板 ID。插件可以报告失败的具体步骤；调用结果仍含已建项目 ID。

### 项目工作项

Backend 的 [`projectWorkItems`](./backend/projectWorkItems.ts) 让插件说明每个项目有多少工作项、各到哪一步、哪些等用户处理，供宿主的总览使用。`read(projectIds, period)` 一次给出全部项目，每个项目恰好一条。没有来源返回 `no_source`，读不出来就抛错，不要用空结果代替。宿主会在界面打开和数据变化时反复调用，读取不能产生写入，也不应按项目逐个扫描。

宿主一次给出本机日历日 `today` 和昨天零点 `completedSince`，各插件按同一时间范围统计逾期、今天起三天内到期和最近完成的工作项。宿主按项目相加，保留成功来源的待办，单独标明未读取的来源。

“等用户处理”的规则由插件沿用自己的查询。待办带 `documentId` 与 `recordId`，宿主打开文档时把后者放进导航参数 `recordId`，由插件的 file handler 定位。`revision` 用于审核时核对当前记录，`deliverables` 只列待审核项最近交付的活动文档。

`review` 沿用插件自己的用户审核，重试带相同的 `requestId`。完成或重复成功返回 `done`，行已变动、消失或不再待审核返回 `changed`。只有文档不归当前插件时返回 `not_found`，宿主才会转交下一家。

`readHandled` 批量读取这些项目中用户已处理、现在仍可打开的工作项。`before` 是不含自身的 Unix 毫秒上界。按时刻倒序合计至少取 `limit` 件，不足则全部返回，与第 `limit` 件同一毫秒的动作必须一起返回。每次处理有独立身份，跳转仍用文档和记录身份。只给用户本人写的意见，勿带自动说明、Agent 退回或无法确认执行者的操作。读取失败抛错，宿主会保留其他插件的结果。详见[总览已处理](../../src/app-hosts/linnya/application/workbench/README.md#已处理)。

### 项目资产与记录查询

`projectReadRuntime.listProjectAssetOriginalNames(projectId, assetIds)` 返回以资产 ID 为键的原名，只包含当前活动项目可用且有原名的资产。文件选择导入取来源 basename，字节上传在接管时传 `fileName`，先准备字节再登记归属时可传 `fileNames`。同一项目同内容取第一次登记的名字，其他项目独立。生成或旧资产缺少原名时省略。

`SemanticRecordPort.readLastWrittenAt(ids, by)` 批量返回当前项目活动容器最后一次记录写入的 Unix 毫秒。默认按容器文档 ID，`owned_tag` 按文档专属标签 ID。共享布局标签可能属于多份文档，不能标识唯一容器。可见空容器为 `null`，不可见或未登记的身份省略。

周期字段的 `gt`、`lt` 和排序操作使用存储的 `nextAt`（Unix 毫秒）。`due` 接受 `asOf`，匹配下次时刻小于或等于该值的记录。调用方开始一次查询时取当前时刻，随后计数、查找与翻页原样传回。无下次时刻的记录不命中，排序时仍在末尾。

对 `object_refs` 调用 `groups` 时，组键为目标 `{kind,id}`。多目标来源可计入多组，同名目标各有一组。文档组的 `label` 取节点名，记录组可在第三个参数传目标的显示字段 ID（可见文本或网址）；省略时按标签及字段顺序取首个非空文本，未填写时 `label` 为 `null`。空关系仍用 `null` 键。回收、已清空、跨项目、容器停用或失去目标标签的边归入 `{kind:'unavailable'}`，该组不交付目标身份或名字，同一来源只计一次。组键可原样用于窗口、计数、定位或写前断言。跨容器目标可能单独改变状态，展示分组时可用项目级订阅重新读取。

插件 Renderer 在组件 setup 中通过 `@app/localization` 的 `useHistoryTime()` 读取历史时间。它与宿主共用当前语言和同一个 30 秒时钟，最后一个使用者卸载后时钟停止。

插件 Renderer 在提交前可经 `@plugin/renderer/modelConfiguration` 调 `readGenerationAvailability()`。Host 同步目录，按确认时使用的文字与图片用途复用 App Server 的运行准入，分别检查当前绑定、能力、路由和本机凭据状态；失败返回原因码与中英文文案键。预检只反映本地配置，不探测供应商网络、额度或远端对凭据的接受情况。确认时仍按当时的配置执行。图片可用时读取 `image.shape`：`size` 对应请求中的 `shape.size`（`WxH` 或模型允许的原生尺寸），`aspect_ratio` 对应 `shape.aspectRatio`。若提交项的 `shape.kind` 与确认时模型接受的形式不同，该项在供应商调用前失败，`batch.progress().items` 保留 `reason: image_shape_mismatch`。

`projectReadRuntime.listProjectImages(projectId, query)` 列出取得项目直接归属或任一活动项目文档归属的本地图片，同一资产只出现一次。仅在对话中出现的附件沿用会话归属，接管后才进入项目目录。按资产 ID 升序续读 `nextAfterAssetId`，每页默认 50 项、最多 100 项。`search` 按本项目上传原名做大小写无关的字面子串匹配；无名的生成图在无搜索词时可见。尺寸来自账本，历史缺值为 `null`。列表只读元数据；将条目的 `thumbnail` 交给 `readProjectImageThumbnail` 会重新核对归属和受管内容，按需返回最长边 256 像素的 PNG data URL。归属已释放、内容不可用或不属于受管预览格式时返回 `null`。

## 可被派到独立对话的 Agent

后端 `AgentDefinition` 的可选字段 `conversationSelectable` 只供用户能从对话菜单选择且可独立启动的角色声明。插件须同步提供可见的 `conversationAgentChoices` 条目。未声明的定义不接收后台派单。该字段与项目记录的 `assignable` 独立，插件停用时不再接单。
