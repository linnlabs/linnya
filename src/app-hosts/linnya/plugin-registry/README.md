# Backend 插件装配与运行查询

`builtin/index.ts` 是 App 的装配入口，负责 platform-only / complete 注册阶段、磁盘插件加载、迁移与运行资源同步。应用版本冻结后才允许完整加载；原来的延迟注册与 `requireComplete` 约束继续适用。

`registry.ts` 只保存已经接纳的贡献及其声明，`pluginRuntimeState.ts` 读取 installed/enabled 事实。SDK、fence 与工具上下文派生在 App 完成注册和启用装配后通过 `registeredContributions.ts` 读取运行贡献，不能为了查询声明反向调用磁盘加载入口。加载插件模块时不能发送业务推送；运行期推送仍必须同时满足“已启用”和“已声明 channel”。Host 的静态枚举与启动用例继续通过 builtin 入口显式保证注册阶段；独立工具测试的组合根也须先注册 platform，不能依赖第一次工具查询偷偷初始化。

SDK 使用 Desktop capability 时直接引用对应 `registry/*Registry.ts` 的窄端口；`desktop-capabilities/index.ts` 供 App composition 选择具体 RPC/Host 实现，不进入 SDK 的运行闭包。这样磁盘加载器可以提供 SDK 合同，同时 SDK 不再依赖加载器或请求装配。

Runtime effect 的身份由已接纳 contribution 中的实际 effect 实例决定。相同 pluginId/effectId 的新 artifact 必须先等待旧实例 deactivate 完成，再 activate 新实例；关闭失败保留旧资源 owner 并中止新实例激活，不能静默把旧 Worker 留给新版使用。重复同步同一 contribution 不重启资源。

停用分两步：可选、同步、幂等的 `beginDeactivation` 先关闭实例接单与对外发布，仍保留内部状态与持久化监听；然后 Host 取消并等待 CLI invocation，最后调用 `deactivate` 释放资源。该调用传入首次收尾起因 `host-shutdown` 或 `plugin-deactivation`，供插件解释本次业务中断。修改 enabled 的同一同步栈即开始前一步，同 ID artifact 替换和直接退出也执行它。不能先释放 CLI 仍使用的资源，也不能让停用后的合法终态事件继续发送 Renderer push；SDK 对未启用插件的非法发布仍报错。停用失败保留原 owner，下一次同步先完成收尾再重新启用。
宿主在启停、卸载和实际安装的运行态切换中统一核对已记录范围的调用。以持久 inode 读取内建 Markdown 正文时，registry 按原 Agent、匹配 `read_file` 的装饰器及其声明依赖识别插件，插件作者无需编写运行取消规则。卸载按移除目标后的启用集合判断，再排空资源和删除制品。新安装以实际装配的贡献判断，尚无法核对的活跃制品保守处理。新增装饰器也属于依赖变化。后台工作能否停用由该插件的 runtime effect 决定。见[持久恢复的输入合同](../application/run-resumption/README.md#输入合同)。

`formatOwnershipCatalog.ts` 回答“这种文件归哪个插件”。已加载的插件优先；卸载或未安装的由 `packagedPluginMetas.ts` 从安装包清单补上，所以卸载并重启后，文件操作、总览和命令行仍能说出需要安装哪个插件。它只说明归属，不代表插件已安装。

`registeredPluginDirectories.ts` 是已准入 Backend artifact 目录的唯一内存记录，写入/清除仍由 builtin 装配负责。Worker factory 等运行消费者只读 getter，不反向 import builtin 加载器。目录记录表示来源归属，不单独授予启用状态或高信任能力。
Renderer 的固定应用槽只由 `rendererApplicationSurfaceTrust.ts` 产品装配映射授予，随 `plugins:renderer-entries` 的 Host 结果传递。已准入 Backend 目录只用于同源核对，不代表授信；开发源码/显式 Backend direct 与生产 resolved bundled artifact 身份分开判断，packaged 不用开发环境变量授权。artifact 身份比较复用构建后的 SHA512SUMS，不宣称发布方验签。通用 loader/registry 不持有知识库 ID 规则，普通磁盘插件自报 builtin 无效。

[本地文件链接准入](./localFileLinksAdmission.ts)在 Renderer 入口装配时复用同一来源检查。只有实际 manifest 声明 `localFileLinks`、已启用且版本与登记目录一致的插件才取得当前装配标识。停用或卸载时立即撤回标识。每次使用时 Main 通过私有通道复核运行身份，App Server 不接收文件地址。桌面授权与查询规则见 [Desktop 文件链接](../../../electron-main/desktop-capabilities/local-file-links/README.md)。

Core Agent 能装配的插件工具只由 `productPluginTools.ts` 授予：它读取知识库公开 manifest 的 `coreAgentTools` 作为产品发行的授权上限，安装版本只能收窄，装配时还要求来源可信（知识库是唯一历史例外，见 [产品模型](../../../../docs/product-model-overview.md)）。它和 citation 领域按知识库历史名称解码旧事件，是 Core 仅有的两处具体插件依赖，都直接引用插件文件并记在 `.baseline/host-plugin-id-references.txt`；不经插件目录里的中转文件，否则插件 ID 门禁看不到。
