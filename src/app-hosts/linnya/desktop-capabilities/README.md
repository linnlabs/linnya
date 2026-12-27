# Desktop Capabilities

这里定义 App Server 可以向 Electron Desktop Host 请求的窄能力，不暴露 `app`、`BrowserWindow`、`ipcMain`、
`shell` 或任意方法调用。每个 capability 必须有 data-only 合同、唯一 composition owner 和独立安全边界。

每项反向 RPC 的方法名、编码、Backend client 和 Desktop handlers 在同一个 `features/*-rpc.ts`。
组合根继续从本目录公开入口装配，registry 仍各自持有一项能力的进程内实例，共用安装与冲突规则。

文件链接的确认和打开走现有插件 IPC。反向 renderer integration 只随插件卸载通知携带插件 ID，
由 Desktop 交给本机文件授权清理，协议保留普通变更通知的空值。

凭据文件由 App Server 自己拥有，不属于 Desktop capability，不提供凭据加解密或插件凭据的 reverse RPC。
文件合同见[文件凭据存储](../../../infra/adapters/credential-storage/file/README.md)。

Backend renderer integration 只发布 Model Catalog、转录进度、Workspace mutation、Todo、自定义 Agent 的失效通知（不带内容）以及已校验的插件 push 事实，并拥有 Model Catalog 订阅的释放函数。Backend 不读取 BrowserWindow；App Server reverse RPC 经严格 DTO 到 Desktop adapter，再投影到既有 Renderer channel。Audio 的 `transcription:progress` 维持单主窗口行为，Workspace 和 `plugin:push` 保持多窗口广播。

插件是否启用与 channel 声明仍由 Backend 校验。知识库的任务与图谱进度由插件正式 schema 生成后走同一 `plugin:push` envelope，Host 不再拥有知识库专属 RPC、任务字段映射或通知 channel。这些事实都通过单向 publish RPC 投影，Backend 不能提交任意 Renderer channel 名。

Worker 结构化克隆中的可选 `undefined` 对象字段，在 RPC 编码前按 JSON 约定省略；数组和其它非法值不会被改写。DTO 校验失败与传输失败统一送入发布者诊断口，不能从任务进度监听器抛出并把正常处理误判为失败，或二次击穿失败回报。相邻真实 pipe RPC 回归覆盖插件任务和图谱投影、非法值诊断，以及非插件通知不变。

App Server 自己完成的账号目录同步，以及任何入口（设置页、CLI、外部 HTTP）提交的用户目录事务，
都通过 `publishModelsChanged()` 发出无 payload 的目录失效通知（后者由账号模型同步生命周期在 start 时订阅、stop 时退订），
Desktop 投影到既有 `models-updated` channel。Renderer 先订阅再初次读取，
因此窗口创建前完成的同步也能由首次 HTTP 快照接纳，不需要缓存通知或向 Main 复制一份模型目录。

对话运行状态同理：runs 表写入后 `publishConversationActivityChanged()` 发出无 payload 的失效通知（50 ms 内合并），
Desktop 投影到 `conversation-activity-changed` 并发给所有窗口；侧栏先订阅再读 `GET /api/v1/conversation/activity`。
信号来源与合并见 [conversation-activity](../application/conversation-activity/README.md)。
[决策卡](../application/conversation-decisions/README.md)提出、答复、撤回或送达后，`publishConversationDecisionsChanged()` 按同样方式投影到 `conversation-decisions-changed`。

跨项目总览由 `publishWorkbenchChanged(stepOnly)` 发出 `workbench-changed`，只说明是否仅工具步骤变了；
合并时间与重读条件见 [workbench](../application/workbench/README.md#变化通知)。

定时任务通过只返回 IANA 时区名的反向 RPC 读取 Desktop 时区。macOS 读取系统时区链接，Windows 使用 Chromium 的时区视图。App Server 用该事实更新固定 Node 进程的时区并重新计算日历计划。

Backend hidden worker runtime 保留已有插件 `hiddenWorkers` contribution、worker id、codec、同步 registry 与调用语义。
`createBackendHiddenWorkerRuntime` 在 Backend 内把请求、取消和响应编解码，Desktop 的
`DesktopHiddenWorkerHostPort` 只接收 worker descriptor 与已经编码的原始 envelope，不接收 codec function、插件实例或
Electron 对象。当前 Electron adapter 继续拥有隐藏 `BrowserWindow`/`ipcMain`、超时、空闲回收与窗口销毁；Backend 插件
注册表和插件 SDK 不再 import `electron-main`。迁移到 App Server 后由 reverse Desktop RPC 实现同一个 data-only host
port，不新增插件接口，也不改变 Renderer 的 Slides raster 等交互。正式 RPC server 还必须对 HTML/preload artifact
路径做 admission，不能把任意路径加载能力开放给 Backend 请求。
App Server 在所有宿主中记录启用插件的 worker 声明并检查 ID 冲突。只有 Desktop 装配反向 RPC 和窗口托管。
无头启动及插件同步可以保留这些声明，真正请求 ready、touch 或 invoke 时才返回 `hidden_worker_unavailable`。
`hasHiddenWorker` 和 `listHiddenWorkerIds` 查询 Backend 中的声明，Chromium 可用性由执行端口判定。

需要实际绘制的Worker可显式声明`renderViewport`，其中channel只接受该Worker当前窗口的物理像素尺寸申请，并限制长宽与总像素。Worker在自身串行任务开始时经preload等待视口调整；Host按窗口所属屏幕倍率换算content尺寸并返回实际CSS尺寸与scaleFactor。不能在Backend请求入队时调整窗口，否则排队任务会改变正在绘制任务的视口。默认Worker保持原窗口行为，销毁注册时释放申请channel。
Hidden Worker 的 register/touch/invalidate 使用严格小 DTO；ready 与 invoke 使用带随机 operation/token 的 AppData
私有 mailbox，因此 Slides 请求和 PNG 结果不会进入 1 MiB JSON frame。Desktop handler 由 composition 注入
artifact path admission，Backend 不能借 worker descriptor 加载任意 HTML 或 preload。
隐藏页面的 error/warning 控制台诊断由窗口 owner 接入 HostLogger，随窗口销毁解除监听；只传文本与源码位置，不传 Renderer/Electron 对象。插件应记录请求标识和异常原因，避免记录正文或资产字节；公开调用结果仍按 codec 返回稳定错误。

Browser Pretext 文本测量也沿同一宿主边界拆分，但不并入插件 hidden worker 接口：Backend 继续拥有
`MeasurementClient`、LRU cache、异步 prewarm 与同步 cache read/fallback 语义；Desktop Host 只拥有不可见
`BrowserWindow`、IPC 和空闲回收，并通过批量 data-only DTO 端口完成测量。App Server 通过反向 Desktop RPC 调用该端口。
Backend 排版依赖中一同装配的 HarfBuzz 与系统字体冷扫描都归 Backend，CLI 和桌面共用，不经 Desktop RPC。
批量文本或 cluster request 同样通过私有 mailbox，worker availability 则在 bootstrap 时冻结，保持同步读取语义。

External authorization browser 只允许 Provider Account OAuth 请求 Main 打开已经由应用用例构造并校验的 URL。
Backend 不直接 import Electron `shell`，该能力也不会开放给 Shell、Profiled Code Sandbox 或插件。reverse RPC client
与 Desktop handler 都只接受 HTTPS URL；这是用户主动发起 OAuth 时的系统浏览器能力，与禁止 Shell 启动 GUI 是两条授权边界。

Desktop raster PDF capability 只接受有序 PNG bytes 与物理页面尺寸。Backend 插件 SDK 不取得 HTML、路径或
BrowserWindow 参数；Electron adapter 负责临时文件、无脚本 Chromium 窗口、打印、超时和清理。该边界为未来
App Server reverse RPC 保留同一合同，不把 Chromium runtime 打进 headless Backend。
PNG pages 与 PDF bytes 通过同一受管 mailbox 往返，RPC frame 只携带不可猜测引用；Desktop 入站仍复核页面尺寸、
非空 PNG bytes 与返回值，不把临时路径或 HTML 暴露给 Backend。

Web Read 的 Chromium fallback 同样由 Desktop Host 拥有隐藏页面与隔离 session。Backend 只取得原
`WebPageRenderer` port；URL、墙钟上限与渲染结果（含主响应状态与访问挑战判定所需的白名单头）使用严格 DTO，取消沿 RPC signal 传到 BrowserWindow owner。
采集警告的种类和数量上限使用 Web 的 `BROWSER_CAPTURE_WARNING_VALUES`，保留同一次采集中的多条不同警告。
最终 DOM 允许达到既有 5 MiB 上限，因此请求与结果统一走私有 mailbox，不进入 1 MiB JSON frame；远程错误会还原为
原 `WebPageRenderError` kind 与可选主响应、数值 net 错误码及子资源失败计数。脚本/样式表与 XHR/fetch 的失败分别传递，
只含计数与合法 net 错误名，不传请求地址或响应内容；网页读取的 policy、timeout 与失败映射不因进程迁移改变。

## 用户确认与打开材料

[文件 RPC](./features/file-reveal-rpc.ts) 在 Backend 完成准入后把绝对路径和原文件名交给 Desktop 检查并打开，界面只得到打开或定位的结果。插件仍只拿原有定位能力。

[提醒 RPC](./features/conversation-attention-notification-rpc.ts) 支持只含类型和件数的清单提示。它没有单一对话导航目标，点击系统通知只唤起窗口，不占用对话跳转事件。
