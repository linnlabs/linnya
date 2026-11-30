# Linnya CLI Runtime Host

本目录是源码版 `linnya runtime start` 的 Node composition root。它与 Electron Main 二选一拥有同一个
App Server Backend 子进程；不会在 CLI 内复制 Backend、数据库、Flow 或插件 registry，也不会 detach
成后台 daemon。终端 `SIGINT/SIGTERM`、启动中断和子进程意外退出都经过 supervisor 的真实收口或失败合同。
已就绪的 CLI 收到终端退出信号时，通过 App Server 活动端口暂停可恢复的前台根运行，等待原 execution 收口后再关闭 Backend。重启后使用 `linnya resume` 继续原 run。启动期间收到信号则直接收口。
launcher 被强制终止时，App Server 还会按 bootstrap 的直接 parent identity 进入同一收口；业务 owner 完成后主动关闭残余 pipe 并释放 Workspace 锁。

CLI Runtime 使用 `_dev_data` AppData，并可显式覆盖 Workspace。Workspace 排他锁仍由 App Server 在任何
数据库恢复前取得，因此 Desktop 与 CLI 指向同一 Workspace 时后启动者会明确失败。会话 HTTP/SSE、历史、
模型目录、Flow、并行运行、命令进程树和崩溃恢复继续由同一 Backend owner 提供。

源码 CLI 与默认开发 Desktop 使用同一 `_dev_electron` profile 根，统一凭据文件位于其中。Shell 仅对可见的凭据路径提供风险审批，不提供 profile 读取隔离。

Desktop 和 CLI 的 App Server 使用同一个 profile 凭据文件，不依赖钥匙串授权，也不创建独立主密钥。
文件读取失败明确报告并阻止覆盖；旧凭据不迁移。Renderer 瞬时通知由空展示
sink 消费，因为权威业务事实已经持久化；隐藏 Chromium worker、Browser Pretext、Chromium PDF、OAuth
浏览器、系统文件管理器显示、Web Chromium renderer 与 Desktop 导出目标会返回明确不可用错误。普通 HTTP
Web Read 仍可工作，其动态页面升级路径不会伪装为成功。

插件声明的 Chromium worker 在无头启动时只登记身份。启用 Slides 等插件后，核心项目和文档仍可打开，
插件的纯后端操作继续走同一注册表。请求实际栅格化时，宿主返回 `hidden_worker_unavailable`，由插件将其投影为具体操作的环境错误。

交互式 TTY 通过独立的 pipe-authenticated Host presenter 读取 command approval projection；它与 Desktop Renderer、Conversation Control CLI 竞争同一个 pending/settlement，先到的合法回复唯一生效。CLI 不生成 Renderer page ticket 或伪造 sender。非 TTY Host 不声明 presenter capability，但鉴权控制端点可用时仍可通过 `approvals` 和 `approval-reply` 查询及拒绝；所有展示和控制通道均不可用时才拒绝请求。

控制端点默认不能批准命令：批准只能来自这个终端的提示（或 Desktop 的审批卡）。`runtime start --allow-external-approval` 把 `allowExternalCommandApproval` 写进这一次启动的 bootstrap `host_capabilities.external_command_approval`，供评测和自动化由脚本代批；它不落盘，下次启动要重新给。没有 TTY 又没给这个参数时，没有任何一方能批准，待审批命令只能被拒绝或随 run 停止而结束，这是有意的默认值。普通 `awaiting_user` 仍由 Conversation Control 的 `respond` 处理。

当前入口是独立 `linnya-cli-runtime.cjs` bundle，由 CLI 通过窄 launcher 动态加载。普通 CLI 命令仍只包含
参数、控制面连接和输出，不把完整 Backend 打进控制客户端。bundle 导出显式 Host contract version；CLI 拒绝加载旧合同产物。
App Server 的应用版本来自根 `package.json`，用于插件最低版本准入及 `linnya doctor` 的 `app.version`。
命令行包版本仍用于 CLI 客户端身份和 `cli.version`。

开发装配可通过进程内 `CliRuntimeHostInput` 显式传入 main bundle 目录，复用相同 supervisor。普通 CLI 不暴露这些 override 参数；实验数据与生产参数不混用。

Runtime 与 Desktop 共用开发环境加载器：只补齐进程环境中尚未设置的 `.env.local` / `.env` 值。
默认连接文件是当前源码目录的 `_dev_electron/runtime/conversation-control-v1.json`，API 与 Qdrant 默认选择空闲端口。
`LINNYA_CLI_CONNECTION_FILE` 可覆盖位置，连接时仍必须核对真实源码根；指定数据根不改变代码身份。
审计默认档位来自启动配置，`audit level` 只修改本实例内存中的新 run 默认值；生命周期与快照合同见
[Audit](../../../domains/audit/README.md)。
