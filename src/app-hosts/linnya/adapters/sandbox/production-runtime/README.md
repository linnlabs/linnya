# Profiled Code Sandbox Production Runtime

这里是 Profiled Code Sandbox 的唯一 App Host 组合根。它负责一次性运行目录、mailbox、Utility ACK/terminal、结果严格重读和 owner 收口；不依赖 Electron，也不处理 Shell 的三档命令权限。

最外层宿主必须显式注入 `SandboxUtilityProcessForkPort`。生产 App Server 只使用固定 headless Node 的 `child_process.fork`；测试可以注入受控 fake。任何 composition 都不能创建第二个 Sandbox owner。

Evaluator 继续使用随包、校验过的 headless Node runtime，并由 Utility 内的公共 local-process owner 负责整棵进程树停止与资源释放。App 关闭必须等待 scope 的 `endOwnerAndWait()`，不存在退出后的后台任务。

## 一次性进程预热

`utilityPrewarm: { idleMs }` 开启后，scope 在一轮运行完全收口后预先 fork 一个 Utility，让它完成启动并停在 ready；下一轮直接对它发送 start，省掉 Node 启动与 bundle 装载（macOS 开发机实测空求值中位数 118→85 ms）。生产 App Server 开启，空闲 5 分钟后退役。

- 每个 Utility 及其 Evaluator 仍只承接一轮。预热进程在 start 之前不接触任何请求、源码或运行目录，运行目录与 mailbox 仍在本轮 execute 时创建。
- 只保留一个预热槽位；首轮结束后才开始预热，未使用沙箱的 App 不常驻进程。空闲 Utility 约占 65 MB 常驻内存。
- 取用前用 `isStartable()` 排除已退出或失败的槽位。若取用时才发现失效，只有 start 尚未发出，或 Utility 明确确认未向 Evaluator 交付运行身份，才允许现场 fork 一次。冷启动沿用原 mailbox 和剩余期限，失败后直接结算。
- 预热失败按槽位记录一次平台、原因、退出码或信号、存活毫秒数和连续失败次数。预热命中并收到 Evaluator ready 才清零。连续失败三次后，本 scope 停止补充预热，后续请求照常冷启动。
- 空闲到期与 `endOwnerAndWait()` 都先发 owner end 并等待退出，失败再强杀；owner 收口等待这些退役完成。

macOS App Server 同时开启 `utilityPrewarm.evaluator`。空闲槽按上一轮堆上限提前启动
Evaluator，额外常驻一个 Node 和所属进程组的 watchdog。新请求的上限不同就退役整个槽位，
按新上限现场启动。首轮、并发未命中和空闲到期后的请求仍使用原启动协议。
Windows Job 没有一次性输入管道，继续只预热 Utility。启动与收口见
[Sandbox local-process](../../../../../features/sandbox/runners/local-process/README.md)。

Evaluator 的启动环境由 runtime resolver 从 Host 注入的环境事实中收窄并冻结。macOS 保持空环境；
Windows 仅保留 `SystemRoot`，因为 Node/OpenSSL 的随机数初始化需要系统目录，完全清空会在
evaluator 入口执行前触发 CSPRNG abort。不得透传整个 Host 环境、凭据、`NODE_OPTIONS` 或命令 PATH。
