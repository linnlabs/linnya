# Linnya Backend Runtime Host Contract

本目录定义 Backend 业务 owner 与外层 Host 之间的启动合同。`BackendBootstrapFacts` 只包含冻结、可序列化的数据；`BackendHostDependencies` 组合现有业务端口与可选宿主能力（凭据文件存储、Renderer 投影、插件隐藏 Renderer worker 的 data-only host、Browser Pretext 文本测量、外部授权浏览器与 raster PDF），但不暴露 Electron 对象、Renderer、环境变量袋或任意进程控制。插件 hidden worker 的 codec 与同步 registry 在 Backend composition 内组装，不属于 Desktop 依赖。

Backend 只存在一套业务启动链：Desktop Electron Main 或源码 CLI Runtime 监督固定 headless Node，App Server 在独立进程中调用 `initializeAppServerBackend` 创建唯一 Backend owner。旧同进程入口、生命周期 facade、Renderer 不可达的启停 IPC 和宽配置对象已经删除。App Server bundle 不加载 Electron runtime；启动事实通过严格 bootstrap 数据进入 headless Node。Desktop 通过窄反向 RPC 提供完整能力，CLI Runtime 只提供终端命令审批及明确支持的 Node 能力；缺少 Chromium、PDF raster、系统 reveal、OAuth browser 或 Desktop export 时显式报告 unavailable。

`processRuntime` 只包含 Backend 自己拥有的 Qdrant、owned pipe launcher 与队列 Worker 运行依赖。它与对话 `conversationExecutionRuntimeFactory` 都由最外层 composition 注入；这样 App Server 可以选择纯 Node adapter，而无需在 Backend 入口里按宿主类型分支或读取 `process.env`。

可选 `agentToolEnvironment` 是 composition 的窄进程内端口，包含配套 ToolRuntime、ToolManager 和 physical file reader。路由将同一组合传给根模型、工具执行、child 和 CLI 工具用例；未提供时保持默认装配。它不进入 bootstrap，不承载具体实验政策，也不按 Agent 身份改变通用工具行为。

App Server bootstrap 使用独立 fd 3 一次性 pipe，不进入 argv 或 lifecycle stdout。帧包含严格 Backend 配置、
`BackendBootstrapFacts`（含 `source / community / official` 发行身份）、Host 在内部环境写入前捕获的 Command host environment 与测量开关；child 完整校验后才可
启动 owner。lifecycle `ready` 必须在 Conversation routes 已挂载后返回真实 API port、renderer token、应用版本与数据库 ready 事实，不能用空 sidecar、部分路由或“进程仍存活”替代业务就绪。

发行身份由 Electron Main 验证并经 bootstrap 传入，Backend 只安装一次只读事实。它不能读取
`LINNYA_DEV_MODE`、`NODE_ENV` 或 `packaged` 自行推导官方身份；稳定合同见
[`shared/distribution-identity`](../../../shared/distribution-identity/README.md)。

Backend 的 start、stop、ready、health 和配置生命周期只属于 App owner。Renderer 不拥有启停或重启 Backend 的 IPC；前端只消费已经过认证的业务 HTTP/SSE 与明确的 Desktop capability。

Provider Onboarding 的账号模型同步 lifecycle 在路由装配时注册到本 owner，本地恢复和 route admission 完成后启动，
远端模型发现不阻塞 ready。关闭时先发出取消并停止接收新请求，等待同步和已开始的单条目录事务结束后再释放业务服务。
这项生命周期是具体用例的窄合同，不扩展为通用后台任务 registry。

App Server 在启动维护前取得 [Workspace 排他运行锁](./features/workspace-ownership/README.md)，
成功收口或进程退出时释放；同一 Workspace 不能同时有两个 Desktop/CLI 执行 owner。

数据库启动事实只携带当前受管运行路径。bootstrap 不传旧 Workspace 迁移专用的 Desktop userData 根，
Backend 不安装旧数据路径 registry，也不从当前路径推导旧文件来源。数据库版本准入由 DatabaseService 负责。

App Server 同样安装 event-loop 响应性 monitor。健康采样不刷日志，只有 p99/max 越过 Backend 阈值才记录结构化告警；CPU 密集型业务必须进入 feature-owned Worker，不能因为已经离开 Main 就在 App Server 事件循环同步执行。

`commandApprovalControl`接入唯一Commands审批owner的窄控制端口。API Server在鉴权bridge就绪后注册可用性、关闭时撤销；不将Renderer票据、TTY或任意执行能力注入CLI。

生产知识库 Worker 按任务向 Host 请求获准的模型能力。模型端点配置、凭据存储与 OAuth 更新留在 Host，插件线程不接收凭据目录、Key 或 token。
边界见[插件受管 Node Worker](../adapters/plugin-worker-queue/README.md)与[受管 Worker 队列](../../../infra/task-queue/WORKER_THREAD_ARCHITECTURE.md)。
知识库的独立诊断脚本通过 `workerModelServices.ts` 在诊断进程装配模型服务，生产 Worker 走上面的宿主调用链。

延迟启动维护由 ServiceInitializer 创建并交给 Backend owner 收口：退出先取消尚未触发的延迟及 Qdrant 重试等待，
已开始的单次存储维护必须完成后才释放队列和 Qdrant。初始化中途失败也执行同一收口，避免关停 ACK 后仍有后台定时器存活。
退出时先关闭插件接单与对外发布，取消在途插件 CLI。待 HTTP、命令、沙箱、后台队列和 CLI 调用收尾后，才在关停阶段内释放插件资源并汇总错误。停用起因沿用[插件注册表](../plugin-registry/README.md)的首次记录。
Workspace 与会话维护不依赖知识库；知识库一致性清理只在首次向量请求就绪后单独调度。

Qdrant 受管 owner 在 Backend 启动时只登记，不启动进程。首次向量请求共享一个启动结果并取得真实端口；启动故障保留并在知识库入口说明，不能让重试查询反复拉起进程。Metadata、原文与历史证据不等待 Qdrant。退出等待正在进行的启动与后续清理，冷态退出不创建进程。

## 启动步骤分两类

只有必需步骤失败才挡启动，由 Desktop 的[启动失败对话框](../../../electron-main/app-lifecycle/README.md)说明原因：
打开数据库、版本准入与 Host 迁移；读取运行保留集（到期清理要靠它保护可恢复的运行）；受管图片目录绑定；
插件运行资源同步（路由依赖同一注册表，注册冲突与 I/O 错误仍会中止启动）；API server。无头宿主同步 Chromium worker 的声明，执行这些 worker 时才检查桌面能力。
受管图片、命令输出、工具输出三项启动清理各自吞下失败、下次启动再跑，仍在开放写入前结束。

其余能力失败时只停掉这项能力，App 照常 ready（`ServiceInitializer` 的 `capabilityFailures`，
本 owner 的 `getStartupCapabilityFailure`）。不新增全局状态机或降级模式，失败的能力在自己的入口返回“不可用＋原因”，
诊断日志各记一条：

| 能力 | 失败时 | 入口说明 |
| --- | --- | --- |
| `background-tasks`：Host 通用音频队列 | 关闭已建好的音频队列并保留失败原因 | 长音频预处理返回原因 |
| `models`：模型目录、Provider 配置与两项配置迁移 | 未初始化的注册表拒绝写入，不覆写已有配置文件；路由装配跳过启动刷新。仅 `user_models.json` 损坏时停用自配来源并保留其归属与偏好，模型与选择器读取、账号状态和解绑继续可用；单条用户模型准入失败只停用该条（见 [Model Catalog](../../../domains/model-catalog/README.md#单个用户模型停用)） | 整个能力失败时，模型、选择器、账号与三种接入入口统一返回 503 和原因 |

`QueueManager` 回收初始化失败的音频队列。转写服务只构造对象，不单独归类。

[知识库插件](../../../../packages/plugins/knowledge/README.md)自行装配资料服务，在激活时创建摄入、图谱抽取与图谱索引队列，停用时关闭。
这些服务的准备失败由插件入口说明，不计入 Host 的启动能力故障。历史 CitationSnapshot 由 Host 单独读取。

## 生命周期回归归属

Host 的相邻 `backendRuntimeOwner.*.test.ts` 通过正式插件向量工厂与 runtime effect 活动口验证冷启动、首次请求、失败收口和退出重试；不注入 KnowledgeBaseService，也不读取插件内部队列。ServiceInitializer 的能力回归只覆盖模型配置、独立 Audio 和必需数据库/插件装配步骤。

知识库三队列的 owner 地址、历史 schema 和项目关联保护属于跨 owner 集成，位于 `packages/plugins/__tests__`。其中真实 Worker 通过插件 SDK 和 Host bootstrap 启动，不以旧 Host QueueManager 的知识库方法代替插件链。停止后的活动必须归零；Audio 的真实线程关闭回归仍由 `src/infra/task-queue/__tests__` 持有。

`BackendRuntimeOwner` 持有[后台送达与派活运行装配](../adapters/conversation-delegation/index.ts)。对其他能力只提供 `getConversationDelivery` 和 `getConversationDelegationReader`。关闭时先解除运行、审批与模型订阅，等已进入接纳的工作退出，再释放数据库。

## 项目收件和登记

路由装配单一项目收件入口，由 BackendRuntimeOwner 持有。命令、Renderer、脚本和本机控制连接使用同一份项目事实。命令接收方就绪后才恢复待登记工作，停止时取消尚未执行的调度。没有长期轮询，也没有额外常驻进程。参见[登记与恢复](../application/inbox-automation/README.md)。
