# Renderer Plugin Lifecycle

Renderer 插件运行时属于 app-level orchestration：它连接主进程提供的启用插件入口、宿主模块、Renderer contribution registry 与各业务 domain 暴露的窄贡献契约。

## 生命周期所有权

- `loader/runtimeRendererPluginLoader.ts` 是运行时插件集合同步的唯一编排入口。App 启动、插件商店安装/卸载和插件 API 就绪通知都调用同一个入口。
- `orchestration/rendererPluginLoaderDiagnostics.ts` 负责加载阶段的诊断投影与发布，快照合同在 `definitions/rendererPluginLoaderDiagnostics.ts`，入口和 contribution 的校验各自沿用原有合同。
- 每次调用代表一个完整的“当前期望插件集合”快照。loader 必须按调用顺序串行提交这些快照，不能合并并发调用；否则安装后立即卸载等后续状态可能丢失。
- 前一次同步失败只影响对应调用方，不能阻断后续快照。诊断状态按真正开始执行的同步编号，不允许并发任务互相覆盖。
- 单个入口的 `import` 有超时（`RENDERER_PLUGIN_ENTRY_IMPORT_TIMEOUT_MS`，30 秒，覆盖开发态 Vite 冷启动转换）。超时按 `reason: 'import-timeout'` 记入该轮 failures，继续处理后续入口并结束本轮同步，App 启动链与串行队列不会被一个不返回的入口堵住；迟到的模块结果直接丢弃。
- 终态为 failed 时，`useRendererPluginLoadFailureNotice` 把未加载的插件和重试操作交给全局通知区，下一轮同步成功时撤回报错；重试由 App 注入，重新走一次 loader 快照与文件处理器同步，提示本身不操作 registry。
- 已启用插件的文档类型还没注册时，要看入口同步结束了没有：有同步在排队或进行中（包括启动后首轮跑完之前）时，availability 是 `loading`，文件树显示普通文档图标、不打错误日志，点击提示“插件还在加载”；同步全部结束后仍未注册才是 `load-failed`。启动时后端插件状态读到之前，插件文档的类型还认不出（`unknown`），文件树同样等同步结束才按“不支持”显示。登记状态由串行同步队列维护，registry 读取队列状态；组件经 `useRendererPluginEntriesSyncPending` 读取。插件变更后启用态一刷新完就排队同步，商店条目放到同步之后再刷新，两者之间只隔一次 `await`；这段极短空档里新启用、且本次运行从未加载过的插件仍可能被判成 `load-failed`，出现实际问题再处理。
- renderer 同步只依赖后端启用态。启动时 `enabledPluginsStore.initialize()` 只读启用态；插件变更后，renderer 同步与商店条目各自刷新、各自记失败，商店条目读失败不能挡住已启用插件加载，插件同步失败也不能让商店停在旧状态。
- 后端插件诊断只进排查日志：App 在启动时的插件加载之后读一次，渲染端 store 不保存诊断，插件变更后也不再读；读失败只打日志。要在界面展示诊断时再给它建状态。
- `loader/hostModuleProvider.ts` 为嵌入式 Markdown 编辑器、工作区引用链接和 Subrun 卡登记加载函数。磁盘插件首次导入对应的 `plugin://host` 模块时，协议模块在顶层等待实现和样式就绪，再导出原函数或组件。解析、创建、替换正文和聚焦仍是同步操作。插件应从按需加载的页面引用这些能力，放在注册入口会把等待提前到注册期。开发态源码继续由 Vite 直接解析 SDK。
- 若安装模块表时已有文件点击在等待首轮注册，Host 同时在后台预热嵌入式编辑器，减少插件页面静态导入该能力时的等待。预热不创建编辑器实例，不阻塞入口注册，失败由实际导入方处理。没有待打开文件时仍按需加载，避免与对话首屏争用。
- 文档预览保留共享端口和同步类型图标查询。只读正文由[预览装配](../workflows/document-preview/README.md)在挂载时加载，消费者在就绪前保留原位图或等候展示。
- `registry.ts` 只负责 contribution 注册、激活状态和各窄 registry 的一致提交/回滚，不负责协调多个外部同步请求。
- 插件 `activate` / `deactivate` 只能在 loader 的串行同步范围内执行。UI 和具体 domain 不得直接操作 registry 生命周期。
- 内置Host port装配以页面为生命周期；开发服务器在热更新（含`update`、`create`、`delete`及原子保存）将重执行`App.vue`时，先整页重载以重建全部port与registry，同时内置port注册均返回产品级dispose函数，在根组件`onUnmounted`或模块HMR dispose时释放。不能只跳过重复注册而保留旧adapter，也不能调用测试清理门面模拟产品dispose。修改这些装配依赖前先保存草稿；普通组件与CSS仍保留自己的HMR边界，规则见[开发启动热更新](../../../../scripts/development/features/renderer-bootstrap-hmr/README.md)。

已激活的插件可从 `@plugin/renderer/localFileLinks` 取得[本地文件链接门面](../../../../packages/plugin-host-contract/README.md#桌面本机文件链接)。[装配入口](./orchestration/localFileLinks.ts)核对当前加载版本与 Host 的准入标识。重复快照保留接收区，停用、装配失败或资格变化会撤回旧引用。文件选择、确认、打开、定位都要在原始用户事件里发起，不能先等待查询结果再打开。

按钮或菜单主动粘贴通过 `@plugin/renderer/windowPaste` 的 `triggerPaste()` 请求 Host 在当前主窗口焦点元素上触发真实 paste 事件；接口不读取也不返回剪贴板内容，插件不直接接触 Preload。只有主窗口主框架且窗口在前台时才接受请求，失败会返回明确原因。

启用状态和商店结果由 `definitions/pluginIpcResponses.ts` 接纳，沿用 Host 的状态、运行时错误分类与磁盘空间合同。
商店列表和详情共用 `PluginActionControls` 和进度条，列表有可用更新时用按钮替换启停入口，详情可同时显示两者。

## 测试要求

磁盘插件通过 `plugin://host/vue.js` 消费 Host 的同一个 Vue runtime。协议模块必须提供插件
源码与 Vue 编译器生成代码所用的导出，包括静态 VNode、slot、props 合并和 ref 判断；只给
Host 挂载 namespace 不代表 ESM shim 已导出它们。发布验收要在真实 Renderer 中 import 随包
入口并打开文档 surface，不能只用 Backend 的插件列表或诊断证明前端可用。

生命周期测试必须覆盖真实状态转换，而不是只断言函数调用：至少验证并发到达的安装与卸载快照按顺序生效、插件不会重复激活、后续快照不会因前次失败而丢失，以及激活失败后 contribution、CSS 和各业务 registry 能完整回滚。

`documentTypePresentation` 是 Host 文档 UI 的窄展示装配：图标取已有文档类型贡献，恢复动作按正式 availability 状态选择启用插件或打开商店。App 将该能力注入 Editor 的 `DocumentTypePresentationPort`；只有用户点击动作才调用既有 store 流程，不开放插件任意启用 SDK，也不绕过 loader 操作 registry。

详情档通过同一 `documentTypePresentation` 读取可选 readonlyPreviewComponent，Editor 获得延迟挂载回调，不解释文档正文 DTO。可用状态变化与弹层关闭负责卸载，组件自己拥有只读内容加载和资源释放。

## 官方应用表面

`applicationSurface` 只供产品组合根显式授信的固定应用槽使用。当前槽位为 `knowledge-base`，
Host 决定 scene、侧边栏和标题栏的位置；插件只提供标题、图标、页面及必要的项目关联和全局弹层组件。
它不是任意路由、窗口或导航注册器。普通注册和磁盘 loader 不能授予槽位，`meta.builtin` 也不是信任来源。

新建项目使用独立的 `projectCreationComponent`：组件持有目录加载与选择交互，只向 Host 交付关联 ID 草稿。
已选下拉项即使未点“+”仍进入提交；停用时仅撤销尚未提交的新建草稿，不清空已有项目关联。
名称输入不等待目录，编辑项目也不预加载知识库。关联写入失败独立提示，已成功创建的项目仍正常打开。

Host 需要的知识库数据只经应用槽成员读取，不调用插件 IPC、不写插件 ID 或频道名：新建项目后用
`saveProjectCreationSelection` 保存草稿，项目概览用 `countProjectAssociations` 显示数量（读失败显示未知，
不当成 0），编辑器引用面板经 `citationSearch` 列出项目关联的库并搜索。上传路由仍由产品组合根授信，
属于 Host 路由，不是插件频道。

查询必须同时满足正式启用状态和 Renderer 激活成功。停用、激活失败或注销后，入口、项目关联及弹层一同
撤销；正在看的旁路页面返回原导航 scope 的工作区，保留项目身份。`prepare(signal)` 在保存原文档之后、
挂载之前执行；切换导航和撤销贡献会取消旧准备。历史引用快照仍由 Host 读取，来源跳转则只将冻结的
source/container/project 身份交给贡献 `openSource`，授权与资料检索由知识库 owner 负责。

文档菜单继续复用 `documentActionMenus`。Host 提供菜单打开时冻结的 projectId、documentId 和实际目标类型，
只委派贡献列出的选项，不拦截平台导出。Markdown 动作可获得仅针对该目标的 `readMarkdownSnapshot`：
活动会话身份吻合时捕获允许的未保存内容，否则走正式文档读取；不向插件暴露 Editor、全局 store 或任意读取函数。
选知识库前已经取得同一文档快照，切换项目、停用或关闭会取消未完成的本地动作。

插件的生成按钮与重试按钮走独立的人工调用入口，Host 在启动时把已有全局确认框接到隔离 Preload。确认摘要只显示插件、项目、种类、项数与图片合计；插件不能提供确认文案或接收模型选择。执行规则见[生成请求](../../../../src/app-hosts/linnya/application/plugin-generation/README.md)。
