# macOS Local Process Runtime

## 1. 实现目标

macOS adapter 为一次命令创建独立进程组，并用系统策略和 owner pipe 保护启动与清理。它向上层提供统一 `OwnedPipeProcess`，不把 PGID、child PID 或 SRT policy 暴露给 Commands domain。

## 2. 启动步骤

1. 校验 Shell executable、argv、cwd、环境和 SRT policy。
2. 启动 owner wrapper，建立 stdout、stderr、owner pipe、ready pipe 和 start gate。
3. watchdog 隔离标准流并忽略 TERM、HUP 后，向 ready pipe 写入 `R<watchdog pid>\n` 并关闭写端。主进程确认完整帧和 watchdog 身份。
4. owner 记录 process group 并发出 gate release。
5. 真实 zsh/命令开始运行。

如果 owner pipe、ready marker、start gate 或资源类型缺失，启动整体失败；不能只使用 `child.stdout` 继续运行。

## 3. 进程组终止

- normal exit：在 root exit 回调中立即收树，与输出排空并行。释放资源时仍需等待 root close。
- user cancel：发送 TERM，等待有限窗口，仍存活才 KILL。
- hard timeout：记录 timed_out，再执行同样的整组清理。
- App owner end：停止所有属于 conversation/App owner 的 execution。
- `ESRCH` 表示目标已经不存在。`EPERM` 可能只是组里剩下等待回收的僵尸，此时继续等到组空，超时才算失败；未知错误和观察超时不能默认为成功。

普通 pipe 和 PTY 共用 [watchdog 脚本与回收流程](./functions/macOsProcessGroupWatchdog.ts)。控制通道同时承担指令传输与崩溃时的生命线。两种 wrapper 都将 fd 3 留给控制通道、fd 4 留给 ready 帧，用户命令不会继承这些描述符。

- 根退出和运行中取消都先写入 `T`，由 watchdog 向整组发送 `SIGTERM`。根退出后直接开始查询，运行中取消则先短暂等待根退出。后台进程切换可执行文件时，`pgrep -g` 可能暂时漏报，不能根据一次列表跳过 TERM。
- 列表只见 watchdog 时可写 `R` 让它退出。owner 继续用 `kill(-pgid, 0)` 确认整组消失。若仍有漏报的后代，沿用从发出 `T` 起算的 0.4 秒宽限期，届时仍未清空就由 owner 直接发 `SIGKILL`。空列表本身也不能证明树空。
- 宽限期满仍看得到后代时，owner 写 `K` 让 watchdog 强杀整组。Utility 崩溃、启动未就绪或列表查询失败时，控制通道的 EOF 触发 watchdog 自主 TERM、等待 0.4 秒再 KILL。未发出解除指令时，存活的 owner 最多等 1.5 秒再直接强杀。直接强杀后仍需确认组空。

进程组空不等于输出已排空，输出 reader 和 raw/text sink 仍需单独 settlement。

## 4. SRT/文件边界

SRT/Seatbelt 是 macOS 的强制文件边界，策略创建和 spawn 失败时必须 fail closed。受限档位按锁定版本的 SRT 策略与 env 增删规则直接以结构化 argv 调用 `/usr/bin/sandbox-exec -p <profile> -- <executable> ...`，不经过外层无 `-f` 的 shell 字符串包装或 `whichSync`。该 adapter 不根据命令字符串猜测路径，也不负责把 Workspace VFS 转成磁盘权限。

权限档、内部数据开关和审批原因由 Commands domain 冻结后传入；平台 adapter 只执行已经决定的 policy。

## 5. PTY 关系

显式 PTY 使用独立 `createMacOsSandboxedOwnedPtyCommandProcess` 路径，仍复用进程组/owner 的终态合同。PTY listener、Readable、native fd 和 screen parser 必须在 finalize 的 `finally` 中释放，release 失败要可重试或显式报告。

node-pty 会关闭继承的 fd，PTY 因此使用独立的 owner、ready 和 gate FIFO。主进程确认 ready 帧与 gate 可写后才 unlink 临时目录并放行用户命令。watchdog 屏蔽 HUP，避免 PTY 会话首领退出时的内核信号提前终止回收流程。

Sandbox evaluator 使用同一个 pipe owner，但 executable 是随包签名的无界面 Node CLI，不是
Linnya/Electron GUI Main。Node 必须成为独立 PGID root；Utility 被强杀后 owner pipe 关闭，
整组仍需归零。LaunchServices 不应为 evaluator 注册 App identity。

## 6. 风险

- root exit 后后代仍可能存活；不能以 `exit` 结算；
- SRT 不可用时回退裸 zsh 会形成严重安全回退；
- `EPERM` 被吞掉会让删除屏障提前放行；
- PTY resize/close race 会触碰失效 fd；
- GUI 启动缺少 PATH 时不能从 App host `process.env` 盲目继承。

## 7. 测试

必须覆盖真实 Electron Utility、macOS SRT、zsh 登录环境、三层进程树、PTY、8 MiB 背压、cancel/timeout、App end 和签名包形状；Sandbox 还要覆盖随包 Node 的 PGID、签名、Utility crash 清理和无 LaunchServices App identity。只在 Node 中 mock `spawn` 不能证明本 adapter 正确。
