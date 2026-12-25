# Linnya App Server Runtime

本目录是 headless Node App Server 的 production composition root。它只消费严格 bootstrap、双向 RPC port 与
AppData 私有 mailbox 根；不导入 Electron，也不读取 PATH、`process.execPath`、`process.resourcesPath` 或可变环境袋。

Host 解析生产启动计划时先创建 AppData 根，再将其作为固定 Node 的 cwd。全新安装不能依赖旧数据目录存在，
也不能把 cwd 的创建推迟到尚未启动的 Backend；目录创建失败应直接上报启动错误。

Desktop 与 CLI 在生成 macOS App Server 的启动环境时固定 `MallocSpaceEfficient=1`。
Apple libmalloc 的空间优先模式会减少分配器保留的空闲内存，包括关闭大块缓存。
这只影响本次后端启动，不透传宿主的分配器开关，也不改写用户命令环境。
该选项依赖系统实现，反复分配时可能增加开销。升级时复测长历史与多图的连续、间歇请求，
分别观察处理延迟、物理峰值、空闲回落和 ArrayBuffer 占用。

这里创建当前 App 唯一的命令权限 authority、审批 host 与命令卡 control host，并把它们同时交给 Conversation
production runtime 和 typed Renderer RPC handlers。Command runner 与 Profiled Code Sandbox evaluator 使用 Main 已验证并
通过 bootstrap 传入的固定 Node executable；Qdrant、Queue Worker 与普通进程树 owner 也只消费冻结事实。

`runLinnyaAppServerProcess` 可在独立开发产物中显式注入 typed composition factory；正式 entry 使用默认 factory。该接缝只替换依赖组合，不增加第二条启动、协议或 Agent 执行链。

Renderer projection、hidden worker、Browser Pretext、raster PDF、OAuth browser 与 Chromium Web Read 都通过
各自的窄 reverse RPC client 注入 Backend。插件和业务代码看不到 RPC peer、Electron 对象或任意 Desktop method table。

bootstrap 的 `host_kind` 只在 composition root 选择投影 presenter：Desktop 使用已验证 Renderer page，交互式 CLI Runtime 使用独立 Host presenter RPC。两者共享唯一 command approval owner、pending 与 settlement；CLI 不伪造 Renderer sender/page ticket。无 TTY 时 Host 不声明审批 presenter，命令权限层 fail closed。

冷建系统字体目录时，组合根经 Backend 排版依赖注入一次性扫描能力。`app-server-font-scan.cjs` 与 Backend 一同解包，
使用同一个固定 Node 和 4 MiB 新生代半区，避免解码临时分配长期留在 Backend。目录与缓存路径归父进程，
子进程不继承应用环境、工作区配置或命令行开关。IPC 断开时退出，正常关闭由字体 effect 等待回收。

独立 Node 先运行 `app-server-entry.cjs`。它先把全局 console 固定到 stderr，再加载 `app-server-backend.cjs`，防止模块初始化日志污染 lifecycle stdout。fd 3/4/5 之外不复用命令行或 Renderer IPC。单独加载业务入口只导出 `runLinnyaAppServerProcess`，不会启动服务。

单次构建把业务入口和分块放在同一目录。语言推理、向量、重排和图片生成在发起请求时加载实现。模型准入同步查询 Anthropic 的思考档位。工具参数说明同步读取 Google、OpenAI、OpenAI-compatible 和 xAI 的参考图能力，因此这些 SDK 和共享协议仍会随入口加载。网页解码按需加载字符集库，命令输出和 HTTP 服务仍有独立的同步依赖。

图片检查、像素处理、转码与文档预览在需要原生编解码时才加载外部包 `sharp`。`linnya image` 在参数解析和授权通过后才加载[命令执行模块](../application/core-cli/orchestration/executeImageCommand.ts)。启动边界门禁在独立进程加载业务入口后核对模块缓存，防止图片库重新进入启动链。

[后端构建](../../../../docs/development/build-and-test.md#4-构建)对业务入口和每个分块分别转义宽字符正则，避免 V8 为整份源码保留双字节字符串。正则的 source、flags 和独立匹配状态必须保持。监听构建保留单文件并跳过转义，带 source map 的调试构建也跳过转义。

`resolveAppServerProcessLaunch` 同时返回纯进程启动计划与冻结的平台 runtime DTO。Windows App 签名只异步检测一次，Desktop 的首次隔离设置与 child bootstrap 共用该结果；不能在 Electron Main 上同步阻塞或为同一 App 重复检测。
bootstrap 同时冻结直接 parent PID。stdio/RPC EOF 是正常 parent-death 信号；平台未及时投递 EOF 时，App Server 的 parent-liveness monitor 会触发同一 shutdown，并关闭失联对端的残余 pipe，避免 launcher 被 `SIGKILL` 后留下半死 Backend。
正常关闭在业务收口、释放 Workspace owner 和发送 control ACK 后，继续读完 RPC，等待 parent
接收 ACK 并关闭写端；两个 pipe 没有跨管道的到达顺序保证，提前销毁读端会让迟到响应产生 EPIPE。
parent-liveness monitor 保留到该传输收口屏障结束，保证 parent 在关停期间崩溃也能完成退出。

凭据文件由本 composition 创建，模型、OAuth、插件和 Web 设置共享一个窄 storage port。路径使用
已冻结的 profileRoot，与 Workspace 分离。读写、权限、并发和故障合同见[文件凭据存储](../../../infra/adapters/credential-storage/file/README.md)。

Backend 启动失败时，`functions/describeAppServerStartupFailure.ts` 沿 `cause` 链（最多 8 层）归类：版本准入错误归为更早或更新的数据；其次看第一个错误码，SQLite 与系统 errno 的磁盘已满、权限、I/O、占用、损坏这几类环境原因优先，并保留迁移步骤；剩下的迁移步骤错误归为数据升级失败；其余如实报告原因未知，只保留可识别的错误码。损坏数据的测试全部在系统临时目录现场生成，不提交损坏的二进制库。

Conversation 路由和启动恢复就绪后，App Server 启动[后台送达](../application/conversation-delivery/README.md)，从工作区核对未登记的派单结果和未送达的消息。无需打开窗口，进程退出时由 Backend 生命周期解除订阅。
