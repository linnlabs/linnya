# App Server Process Adapter

本 adapter 把 App Host 的最小控制协议绑定到一个不 detach 的 Node 子进程。生产 composition 必须先通过
`headless-node-runtime` resolver 得到固定随包 Node，再把绝对 executable、entry、cwd 和白名单环境注入这里；
adapter 不读取 PATH、不使用 `process.execPath` fallback，也不认识 Electron Utility。

Desktop 和 CLI 启动的 App Server 使用随包 Node 24.24.0 的 `--memory-saver-mode`、`--max-semi-space-size=2` 和
`--heap-growing-percent=1`。新生代半区上限为 2 MiB。长历史按位置复用计量后，这个大小能减少重复遍历时的小回收，
同时限制临时对象与图片编码、上传缓冲区的重叠。继续加大半区会抬高连续多图峰值。
节省内存模式让 V8 更积极地回收短命对象，堆增长因子设为 1.01。实际扩容仍受最小增长步长等约束，没有设置老生代硬上限。
这组参数也影响同进程的 Worker 线程，持续分配时可能增加回收次数。升级随包 Node 时需复测启动、
长历史重放、混合上传、空闲回落和处理延迟。
独立字体扫描、命令和沙箱子进程沿用各自的启动参数。

启动它的 Desktop Main 或 CLI Runtime 是唯一 process owner。正常退出先发 `shutdown` 并等待确认；parent 消失时 child 通过 pipe 和 bootstrap parent identity 进入同一收口。stdout 只解析有界控制帧，普通日志从 stderr 上报；Command stdout/PTY 不经过此 adapter。
受管 Worker 的普通 stdout/stderr 由队列显式捕获并导向诊断 stderr，不允许自动继承到控制 stdout。
supervisor 在关闭非法协议连接前记录原始失败原因，避免只有后续 RPC 已关闭的次生错误。

`waitForExit()` 只在 `start()` 后可用，并返回真实 code、signal 与是否由宿主 shutdown 发起。CLI Runtime
用它把运行期 child 崩溃投影为失败；Desktop App owner 用它维护关闭/更新所需的已退出事实。正常 shutdown 仍以业务 owner 的收口屏障为准，不能只看进程消失。
正常 shutdown 还要求 child 以退出码 0 自然结束；收到业务 ACK 后仍需信号终止的进程不能报告成功。
启动超时（默认 30 秒）覆盖 spawn 到 ready，但不含数据库阶段：收到 `startup_progress` 的 `started`
后暂停计时，`finished` 后重新开始完整计时。数据多的库升级可能需要几分钟，中途终止只会让当前迁移步骤
回滚、下次启动重来。进度经 `onStartupProgress` 交给宿主；Desktop 据此显示升级窗口，CLI 不订阅。
启动管道只在真实 `spawn` 后写入；启动失败与正常退出都以 `close` 收口，保留原始启动错误，
不让不存在的 executable/cwd 再产生未捕获 EPIPE 或无限等待退出。

App Server 自己拥有的短命字体扫描进程只使用 Node IPC，和宿主控制协议隔离。只传文件身份与编码后的目录，
子进程不读取或写入目录缓存。只有正常关闭才接纳回复，停止时终止该进程并等待 close。

fd 3 是一次性 bootstrap pipe：Host 写入已经由 App Host codec 校验的单帧后立即 EOF，child 在启动任何 Backend
owner 前读取并复核。fd 4 只允许 child 向 Host 写 RPC，fd 5 只允许 Host 向 child 写 RPC；数据面不复用控制
stdout，也不经过 Renderer IPC。RPC 只暴露 composition 注入的 handler registry，业务层必须再用严格 DTO adapter
包装 raw method，不能持有 supervisor 或 transport peer。

控制 stdout 与 RPC pipe 互不保序。ready 之前 RPC 或 bootstrap pipe 先报错时，supervisor 最多等 2 秒的 fatal 帧或
进程退出再判失败：child 因数据库等原因启动失败时，宿主拿到的是 fatal 帧里的失败类别，而不是 `write EPIPE`
之类的传输错误。ready 之后的传输失败立即按协议错误处理。
