# 14 · 生命周期：安装 / 启停 / 卸载 / 升级

> 适用场景：理解插件运行目录、启动时序、安装卸载升级链路与回滚语义。

## 运行目录

用户插件目录由 `LINNYA_PLUGIN_ROOT` 指定。active 布局：

```text
<userPluginRoot>/
  <pluginId>/
    active.json
    <version>/
      plugin.json
      SHA512SUMS
      assets/
      dist/
        backend/
        renderer/
```

- `active.json` 记录当前 active artifact 版本；带 `previousVersion` 时，加载失败后端 loader 会尝试回滚重载上一版本。
- SQLite 这三个版本字段语义不同，不可互换：`installed_plugins.version` 是**已安装 artifact 版本**（由 `PluginUpgradeRunner` 写成 `plan.targetVersion`，与 manifest 对齐）；`installed_plugins.schema_version` 是**数据迁移账本版本**（由 `PluginMigrationRunner` 维护，对应 `plugin_migrations`）；`plugin_active_versions`（+ 磁盘 `active.json`）是**当前运行 active artifact 指针**。
- 开发调试完整 artifact 用 `LINNYA_PLUGIN_DIRECT_DIRS` 指向插件版本目录，优先级高于 active 布局。
- 只把外置 backend 接入开发 Host 时使用 `LINNYA_PLUGIN_BACKEND_DIRECT_DIRS`；它不会把 Renderer 强制切换成 artifact，Renderer 仍可走源码入口与 HMR。

## 启动时序

1. Electron main 注册 `plugin://` scheme 和 handler。
2. `prepareBuiltinPluginRuntimeEnvironment()` 把预置官方插件 **stage** 到用户插件目录，只复制版本目录，不写 `active.json`。
3. 核心数据库迁移完成（插件状态表、快照表就绪）。
4. `bootstrapBuiltinPluginLifecycle(db)` 先恢复已提交的激活，再激活 staged 预置版本：临时加载该版本 backend 生成迁移计划，迁移成功后才写 `active.json`；随后登记 active backend 插件、应用 schema、执行 plugin migrations。
5. renderer 通过 `plugins:renderer-entries` 获取 enabled 插件前端入口，动态 import 并注册 UI contribution。

> 不变式：`active.json` 只能在对应版本的插件迁移成功后写入。启动早期 seed 不允许切 active。激活编排会在迁移前 preflight 读取旧 active；迁移事务提交时同步写 `plugin_active_versions(status='activating')`，再写 `active.json`；成功后标记 `active`，失败后标记 `failed`。成功升级时写入 `previousVersion`，供下一次 backend 加载失败时回滚。

## 预置 Seed 规则

- 用户没有 active 插件时，复制预置版本目录并等待 DB lifecycle 激活。
- 用户 active 版本低于预置版本时先 stage 新版本；高于则不降级。
- 预置 staged 版本激活成功后，如果之前已有 active 版本，`active.json` 必须写入 `previousVersion`，不能丢失回滚链。
- 用户主动卸载过（`plugin-user-removed.json`）会阻止自动 seed。
- 目标版本目录已存在时，manifest 身份和 `SHA512SUMS` 必须与预置 artifact 一致；同一版本出现不同内容会立即失败并要求提升插件版本，绝不覆盖或静默沿用旧目录。
- 首装 staged 激活失败会还原为未安装；已安装但禁用的插件完成随包升级后仍保持禁用。
- 迁移回滚不会给旧 artifact 发放新的装配授权。需受管资料权限的可选插件若无法通过当前发行组合验证，Host 保留旧安装记录、指针和资料，但不加载其贡献；商店显示“无法加载”，Core 及其它插件仍可启动。
- 发行目标可用 `package.json#linnya.release.installByDefault=false` 选择按需安装。随包准备生成 `.install-on-demand` 装配标记，早期 seed 不为它复制首装文件；已激活版本仍正常升级。Backend 初始化主库后，只按可信声明的 `userDataTables` 或 `source` 实际文件块判断旧资料并自动安装。空默认库、空索引、日志不触发安装；用户主动卸载、有清理残留时均不自动安装。显式开发直载不受随包默认安装策略影响。

远程安装同样不能只凭版本号复用既有 staged 目录。安装流程必须先下载并校验远程 zip，再比较解包 artifact 与既有目录的 `SHA512SUMS`；只有身份一致才返回 `already-staged`，内容冲突必须失败且保留原目录与 active 指针。

## 后端 / 前端加载

- 后端 loader（`diskPluginLoader.ts`）发现目录后校验 manifest、兼容版本和入口路径。平时启动只执行可选清单，没声明清单则直接执行完整后端。每个入口都核对插件 ID 和版本。同一 pluginId 只接纳第一个实例，启动装载失败时 active 布局尝试回滚 previous。
- 有清单时，登记 IPC、记录启用、停用与退出查询、派生工具上下文均可保持未加载状态。首次业务调用依照[后端清单规则](./03-backend-contribution.md#按首次调用加载)补登记并同步启用。加载失败记入 `pluginDiagnostics`，原错误返回本次调用，下次使用重试，运行中不改 active 指针。
- 随包新版本候选和显式安装、远程升级的迁移计划都通过 `loadFullBackendForMigration` 先加载完整入口。失败沿用原安装失败流程，保留原指针和数据库。若等到首次使用才发现新版损坏，此时迁移可能已经提交，单独换回旧代码无法恢复旧数据。已经激活的版本在打开新工作区时补跑迁移，不再重复这项检查。入口见 `src/app-hosts/linnya/plugin-registry/builtin/index.ts` 和 `src/electron-main/plugins/install/diskPluginUpgradePlan.ts`。
- 前端 loader：只加载 enabled 插件 entry；登记 contribution 后注入 CSS，再调用 `activate()` 挂载 renderer port。下一次同步时如果插件不再 enabled，会先调用 `deactivate()` 注销 port/watchers，再移除该插件 CSS；单插件失败只记 warning，不阻断其它插件，且会撤回本次已注入的 CSS。
- 启动 reconciliation：若 `plugin_active_versions` 里有 `activating/failed` 记录，平台会对照磁盘 `active.json` 修复或记录失败；若记录为 `active` 但磁盘已经被 loader 回滚到 `previousVersion`，平台承认 runtime rollback，不把坏版本强行写回去。

## 启用和停用

- 状态写入 `enabled_plugins`；未安装不能启用；required 不能停用；启用前确认依赖已启用，停用前确认无被依赖。
- 启停后重建工具注册表并清 agent task cache，模型可见能力立即收缩。
- renderer 收到 `plugins-changed` 后重新拉取 enabled renderer entries，同步 `activate()` / `deactivate()`、file handler 与 CSS，避免禁用插件后 pageContext、toolRefresh 或创建 handler 残留。
- 停用不删除 runtime 文件，也不删除数据。
- 清单里有 `ownedFileTypes[].workItems` 的插件，本机有任务表时，停用和卸载前先向用户说明影响：待办和进度不再显示、数据保留，并给出任务表数和等用户处理的任务数。
- **禁用仍迁移**：已安装但禁用的插件，启动时仍执行 pending 迁移（语义口径见 [06 数据库](./06-database.md)）。
- 安装、远程安装、启停、卸载按 `pluginId` 串行执行；不同插件可以并行，同一插件不能交错写 DB、`active.json` 和 runtime 资源。
- 不同插件共享一条状态提交与运行态刷新队列，刷新按当时的启用事实读取注册表，避免另一个操作拿旧启用列表重新激活已卸载插件；下载和数据清理不占用该队列。
- 远程安装在下载前记录该插件是否已安装，等轮到它切换运行态时，再查共享注册表决定是否登记。下载期间其它插件可能重建注册表，移除卸载后残留的同版登记。此时同版重装也要从当前激活目录重新登记，再同步运行资源和通知商店。生成迁移计划时临时加载后端不代表它已经登记。
- 允许保留当前 Agent 的插件停用或卸载时，Host 同步撤下已注册工具；正在执行并由 owner 标记为繁忙的调用先阻止操作，模型迟到但未开始的调用则收到「本次调用未执行」，原运行继续。已进入执行意图但结果未知的恢复对账不适用此规则。
- Hosted Plugin Command 属于 backend runtime resource。停用、卸载或 active 版本切换前，host 先把旧 command 标记为 draining，拒绝新 invocation，abort 并等待已进入的 invocation；完成后才注销 hidden worker 和 runtime effect，再激活新 contribution。禁止先卸载 worker/coordinator、再等待旧命令自然结束。

## 卸载和重装

默认卸载（`uninstallPluginLifecycle`）：`installed=0`、删 enabled、标记 `user_removed=1` 和移除 SQLite 激活记录在同一事务提交。提交后写磁盘移除标记，再移除 active 指针与版本目录；若此时中断，启动在加载插件前按已提交的卸载记录收尾，只触碰插件运行目录。**不删数据表、不清迁移账本**。重装清除移除标记、重装 runtime 文件、复用原数据与 migration ledger。

随包插件的本地卸载不依赖远程服务开关。商店列表由 Host 投影 `bundledSourceAvailable`，只有非 required 且存在随包 artifact 的插件显示卸载/从随包安装入口；远程服务开关仍只控制远程安装和更新。启动 seed 尊重用户移除标记；用户明确点击“安装”可以重新 stage 并显式越过该标记。

显式安装先按 `SHA512SUMS` 核对随包文件内容与必要入口，再覆盖失败残留或登记安装；清单缺失、内容读不到或无法匹配时保持未安装状态。这是对随包文件损坏的检查，不等同于发布者签名，也不在每次启动时重算所有 active 文件。

显式随包安装把 installed、enabled、SQLite 卸载标记、迁移和 `activating` 账本放在同一事务。提交前失败或中断，原状态不变；返回失败时只清本次新建版本目录，中断留下的 stage 可以重试覆盖。提交后才更改 `active.json`、移除磁盘卸载标记并刷新运行态。后续步骤失败时保留已提交状态与 artifact，提示需重启；启动用账本对齐 active 指针，再清理已完成安装留下的旧标记，不回滚已提交的迁移。

### 可选数据清理

- 清理范围取当前可信装配的 `dataStorage.directories` 和 `ownedTables`；`userDataTables` 仅用于识别资料。没有声明可清理目录的文档插件不提供删除数据。卸载后也可从详情单独清理，声明取 Host 随包副本，不依赖卸载掉的运行目录。
- 新版的根在 `Workspace/Plugins/<id>`。旧顶层目录只在 [产品遗留根登记](../../../src/app-hosts/linnya/plugin-registry/definitions/legacyPluginDataRoots.json) 中声明的唯一 owner 与可信来源同时匹配时使用。生产当前只兑现随包声明和与它一致的已安装副本；开发只允许正式 checkout 插件目录，不采用任意直载目录。旧根登记不是新插件扩展点。验签 catalog 的远程来源与历史版本证明另行实现。
- 清理前停止插件运行，异步逐项删除目录内容，“停止”不回滚已删除的文件。删表、删迁移账本、归零 schema 版本和移除清理记录在同一 SQLite 事务，不会留下“表已删但清理标记仍存在”的已提交状态。中断重启只恢复任务为“清理未完成”；用户重试时重新验证当前声明，旧记录不授予删除权限。清理完成前不可安装。
- 清理时的数字只计本次成功移除的文件和目录，不估算百分比，也不把上次尝试已删除的条目算进来。有限频率的进度更新只刷新本机数据面板；重启后的恢复仍以清理账本为准。
- 经来源验真并持有产品批准的旧资料根的插件可通过 `dataStorage.citationSourceTable` 声明带有文本 `id` 的自有资料表。清理完成的事务只保留已删除来源的持久命名空间和 ID（不依赖导航或页面声明），供历史对话核实「来源已删除」，不保留原文，也不把停用、仅卸载或清理失败当作已删除。
- 占用按 `stat.blocks × 512`，嵌套分类不重复计算。后台摘要完成只发商店数据事件；不用 `plugins-changed`，不重加载插件运行时。
- 「停止统计」只中止当前占用扫描，保留上一份摘要和清理状态，不会删除数据或把旧摘要当成新结果。重新统计或插件数据发生生命周期变更时才会重新读取。
- “显示文件位置”只传插件 ID。Backend 用与清理相同的可信声明定位已存在的数据根，再请 Desktop 在系统文件管理器中显示；Renderer 不获得磁盘路径。

## 远程安装和更新

入口 `plugins:installFromRemote`。官方 Desktop 只从已验签的插件 catalog
`https://download.linnya.com/plugins/catalog/<channel>.json` 选择版本（签名、序号与撤回规则见
[生产分发与信任](../production-distribution-and-trust.md)）；只有验签通过的 `official` Desktop 能通过门禁，
源码运行与社区打包不连接该服务，普通环境变量不能覆盖运行时下载地址。未签名的
`<pluginId>/latest.json` 只用于开发与 R2 smoke，不产生安装回执，启动期也不会准入。

安装不存在 DB-only 入口：任何「安装」都必须先拿到插件版本目录并完成迁移/active 指针切换，不能只把 `installed_plugins.installed` 改成 1。

链路：

1. 拉取并验签 catalog，选出本 Host 兼容的最高版本，以及本平台所需的原生运行时（`requiresRuntimes`）。
2. 列出需要下载的组件：已安装且回执、可执行文件摘要都通过复核的运行时不进入计划。按 catalog 声明的
   `size + unpackedSize` 预检磁盘空间，不足时不发起任何下载，错误附带需要与可用字节数。
3. 发出 `planned` 进度事件，然后依次下载运行时与插件包。下载是流式的：边下边算 sha512 并写入临时文件，
   字节数必须与签名声明完全一致，超出立即中止；正常读完却少于声明、或摘要不符，判定为包体不一致。
4. 解压逐条目流式写出并累计真实字节数，超过签名声明的 `unpackedSize` 即拒绝（防压缩炸弹），并防路径越界。
5. 校验 plugin.json/entry → 落版本目录 → 写安装回执 → 加载新 backend 生成升级计划 → 标记 installed →
   `activatePluginVersionWithMigrations()` → 迁移成功后写 active → 通知 renderer。

进度与取消：Host 通过 `plugins-install-progress` 向所有窗口发送 `{ pluginId, progress }`，`progress` 为
`planned`（本次下载清单与字节数）、`downloading`（按约 100ms 节流的已接收字节）或 `installing`（下载完成，
开始解压与落盘）。`plugins:cancelRemoteInstall` 只在下载阶段生效；进入 `installing` 后不再中断，避免留下半个版本目录。
取消前已装好的运行时保留，它们已通过完整校验，下次安装直接复用。Renderer 等待 `plugins:installFromRemote` 结果的上限放宽到 1 小时（插件数据清理同样），慢速网络下仍在进行的安装不会被报成失败；页面导航只取消等待，后台安装继续，最终状态以进度事件与 `plugins-changed` 为准。

不随包分发的官方插件（`linnya.release.distribution: "remote"`）：安装包在 `resources/plugin-declarations/<id>/plugin.json` 只带它的声明。声明让该插件即使未安装也是“已知插件”：商店列出它、展示介绍与本机资料（含早期版本遗留数据与清理），安装按钮走远程安装。按需插件（`installByDefault: false`）在本机已有资料、尚未安装且用户未主动卸载时，App Server 启动后后台从已验签 catalog 自动安装（取代随包时代的“有资料才复制随包副本”）；没有资料不下载，失败只记诊断、下次启动再试。本次运行从未加载过的插件安装后直接登记，不需要重启。

商店升级已登记的后端时，宿主按实际服务版本核对每条尚未执行的迁移。插件可以在 backend 的迁移定义上声明 `compatibleFromBackendVersion`，表示从该版本起的旧后端已验证可以在新数据上查询、写入和重放回执。所有待执行迁移都覆盖当前服务版本，或没有待执行迁移时，宿主沿用在线安装：SQLite 和磁盘指针可先更新，新命令在重启前仍使用旧后端。固定读取与重试授权沿用[原运行恢复合同](../../../src/app-hosts/linnya/application/run-resumption/README.md#输入合同)。

任何一步缺少兼容声明或不覆盖实际旧版时，宿主把已验签制品登记到当前工作区的 `plugin_pending_upgrades`，保留旧表、安装版本和 active 指针。商店显示“重启后迁移”。宿主停止该插件接收新命令，等已受理的 CLI 调用交付结果；其他插件继续接单。用户重启后，新工作区宿主重新校验制品和当前签名授权，先迁移，再登记新版和开放入口。迁移事务失败时保留原表及旧版；迁移已提交但指针未写好时，保留意图到下一次启动继续，避免让旧后端接触新表。成功后指针只保留可服务新表的版本。卸载会撤销暂存意图。

从外部终端直接运行的单次插件写命令可以在业务回执持久化、全部业务动作结束后，经可选 `deliverCommittedResult` 提前交付最终成功输出。插件正常返回时必须交付同一份输出。Canvas apply / arrange 的已提交结果使用此合同，待批准和预演沿用普通结算。旧后端在兼容升级期间继续服务时，宿主核对原运行的首个工具决定和该调用的持久结果，允许原调用正常结束。此路径不新增工具执行授权。未提交的调用、后续仍要调用模型的运行及撤权后的重试继续按原准入处理。

带默认值的加列与回执列重命名有各自的[桌面商店与 CLI 验收](../../../scripts/e2e/plugin-remote/stateful-upgrade.acceptance.mjs)。在途写入可能已经提交业务事务，随后才收到工具取消。具备幂等回执的命令应使用原对话、原执行者和原请求 ID 查询或重试。

商店：远程条目来自 `plugins:remote-catalog`；只在 catalog 中的插件进入「插件市场」，卡片显示下载大小（只计本机未安装的运行时），已安装插件在 catalog 有更高可装版本时显示「有新版本」，由用户点「更新」，打开详情不会自动下载。安装中卡片只显示进度，取消在详情页；失败的卡片显示红色「安装失败」与一句原因，详情页给出完整说明与「重试」（需要更新 Linnya 时不提供重试）。来源已开放但连不上时页面顶部提示，未安装插件的安装按钮不可点，已安装插件照常使用。进度订阅常驻，离开商店后安装继续，回来接着显示。

失败类别（`PluginOperationErrorCode`）：服务端明确拒绝为 `source-unavailable`；连接失败或中途断开为 `network`；
用户取消为 `cancelled`；大小、摘要或解压后大小不符为 `artifact-integrity`；空间不足为 `disk-space`（附
`diskSpace.requiredBytes/availableBytes`）。任何失败都删除临时文件，不改变现有 active 版本。migration 失败
SQLite 事务回滚；新 backend 加载失败则安装失败。同一插件的生命周期写操作由平台排队，但插件迁移仍应保持可重入，
保证崩溃恢复或重试时不会破坏数据。

## 数据迁移和回滚

- `PluginUpgradeRunner`：校验兼容范围 → 判断升级/pending migration → 按 `ownedTables` 建数据快照 → 同一事务执行迁移并更新版本 → 成功丢快照、失败事务回滚（快照只是兜底）。
- `PluginMigrationRunner`：拒绝「DB schema 高于代码声明」；pending 迁移按严格递增执行并记账。
- `activatePluginVersionWithMigrations()`：先校验目标版本目录并记录旧 active，再跑迁移；迁移事务内同步写 runtime active 账本，只有成功且旧 active 未变化时才写 `active.json`。因此崩溃不会留下「active 指到新代码但 schema 仍旧」或「DB 已升级但启动无从修复 active 指针」的组合，也不会在并发生命周期操作后覆盖别人刚写入的 active。
- `plugin_active_versions.status` 语义：
  - `activating`：迁移账本已提交，active 指针切换尚未确认完成，启动可尝试修复。
  - `active`：DB 与磁盘 active 指针曾经完成同步。
  - `failed`：active 指针修复/切换失败，需要商店或诊断界面展示原因。

## 插件商店数据

- 商店列表 IPC（`plugins:store-list`）基于 `listRegisteredBackendPluginMetas()` 读取已加载 contribution meta，再叠加 `listStates()`，**不是 `packages/plugins/*` 全量扫描**。required 插件不进商店列表；未装配插件未来由验签 catalog 补充，不允许 Host 回到私有源码 meta import，也不允许按某个下游插件 ID 添加预览门禁。
- `PluginStateView.state='missing'` 只表示当前不可运行；`reason='用户已卸载该插件'` 表示用户主动卸载过，区别于从未安装的 `reason='插件未安装'`。商店和 seed 逻辑不能把两者重新折叠。
- 详情优先读当前安装目录 manifest；missing 时读随包预置目录，保证卸载后仍能看详情和安装入口。
- 商店列表可见的官方插件，详情页必须能从 active artifact 或 bundled artifact 读到完整展示 manifest。`enabled` / `disabled` 但 active artifact 暂不可用时，必须回退 bundled manifest；不能只返回 DB 里的 base meta。这个场景常见于首次 seed 前、开发态直载缺口、迁移中的重型插件。
- 展示字段只来自 manifest（`details`、`releaseNotes`、`skills`、`agents`、`homepage`），不要从 README 读取。
