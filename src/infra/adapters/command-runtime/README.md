# Command Runtime

## 1. 作用和边界

`command-runtime` 是命令执行的跨平台基础设施，负责把已经冻结的 launch request 变成可观察的 pipe/PTY runtime，并把字节投影成 raw、Agent text 和 terminal screen。

它不负责：

- 权限档位和高风险规则；
- 对话目录准入；
- Agent 工具注册；
- SQLite/audit 写入；
- 平台进程树 owner 的具体实现；
- Sandbox workload capability。

平台树 owner 在 [local-process-runtime](../local-process-runtime/README.md)，业务编排在 [Command Host Adapter](../../../app-hosts/linnya/adapters/commands/README.md)。

## 2. 代码树

```text
src/infra/adapters/command-runtime/
├── environment/       用户环境、PATH、Shell profile 和编码快照
├── output/            raw artifact writer、decoder、parser、text sink
├── pty/               terminal transcript 和 headless screen
├── runner/             disposable runner、child protocol、owned lifecycle
├── platform-runtime/  platform launch DTO、失败分类、launcher
├── working-directory/ cwd file system port
├── macos/              SRT + PTY/pipe 的 macOS command wrapper
└── windows/            command 专属 PTY/native Job owner
```

目录不能按“方便 import”重新合并。`output` 不得导入 `runner`，`runner` 不得导入 permission feature，平台目录不得向 Commands domain 反向暴露 native 类型。

Windows 各档均使用当前用户和同一 Job/ConPTY owner，不提供内部存储读取隔离，也不创建账户服务。命令风险与审批仍由 Commands / App Host 负责。

## 3. 公共进程合同

runtime 通过 `OwnedPipeProcess`、`OwnedProcessRootExit`、`OwnedProcessTreeStopResult` 和 `OwnedProcessResourceReleaseResult` 表达四类资源事实。上层只使用这些稳定合同，不直接看 `ChildProcess`、`Readable` 或 native binding。

### prepare/start/stop

```text
prepare: 创建内存 controller，不创建 OS 资源
start: open transport → fork Utility → start request → observe started
stop: 只对未收到可信 terminal 的 runtime 发送停止
settle: terminal + output + tree-empty + release
```

prepare 与 start 分开，是为了让 conversation delete 或 App owner end 能停止“已经被 owner 接管但尚未 spawn”的 runtime。

## 4. Pipe 和 PTY 必须分路

### 普通 pipe

- stdout/stderr 两条独立 Readable；
- 从启动开始关闭 stdin；
- 每条流独立 sequence、decoder、ANSI parser、CR logical line；
- raw artifact 保存两份 stream；
- Agent observation 返回稳定文本 delta 和 cursor。

### PTY

- terminal 单流；
- 支持 write、submit、eof、resize；
- raw artifact 保存 terminal transcript；
- parser 维护 screen grid、scrollback、样式 allowlist；
- Agent text 和 screen snapshot 独立投影。

不能为了共用代码，把 PTY 当成 stdout/stderr 的特殊名称，也不能让 PTY control 消息绕过普通 output backpressure。

## 5. Runner 消息和身份

每次 runner 使用 execution identity、owner generation 和 transport generation。所有消息需要验证：

- protocol version；
- execution identity；
- stream/mode 是否与 launch 一致；
- sequence 是否严格递增；
- observed bytes 是否与已接收字节一致（启用 `direct_raw_output` 时改为核对 `inline_delivered_bytes` 与已接收内联字节一致，且 `observed_bytes >= inline_delivered_bytes`）；
- terminal 是否只能出现一次；
- close 是否只来自当前 Utility。

错误身份、重复 ACK、跳号、terminal 后 output 或 output 后错误终态都必须关闭接纳，并保留已确认前缀。不能因为消息“看起来像当前命令”就放宽校验。

## 6. Output 链

```text
platform Readable
  → synchronous accept / exact byte ownership
  → (direct_raw_output pipe 模式) runner 延迟直写宿主预分配的 raw 文件 + 有限前缀内联 IPC
  → raw artifact adoption / writer
  → decoder
  → control sequence parser
  → stable logical line
  → bounded Agent text preview
  → ToolOutputStore writer
```

### 6.1 Runner 直写原始文件与混合内联 IPC（pipe 模式）

- Host 在 `command_runner_start` 中可通过宿主私有字段 `direct_raw_output`（刻意排除在 `CommandLaunchSnapshot`、审批、审计、用户环境与 Renderer 之外）传入独占预创建的 `stdout_path` / `stderr_path`；
- Runner 延迟打开目标文件：0 字节通道不触发任何文件系统 syscall；首个非空块到达时先做 `lstat` 校验常规文件并拒绝符号链接，再以无 `O_CREAT` 的只写标志（POSIX 叠加 `O_NOFOLLOW`）打开并核验 `fstat` 为空常规文件；
- Runner 为每条通道维护有界待写队列（默认 512 KiB 高水位暂停子进程 `Readable`，256 KiB 低水位恢复），边顺序写盘边更新增量 SHA-256；若发生磁盘错误（`ENOSPC`/`EDQUOT`/`EACCES`/`ENOENT`/`EIO` 等），记录首个分类失败与精确 `last_persisted_offset`、关闭句柄并立即恢复 pipe 排空，避免子进程死锁；
- 取消、hard timeout 与 `abortSignal` 始终立即停止整棵进程树，不等待被背压暂停的 pipe；发送 `command_runner_terminal` 前等待全部已入队直写落盘并关闭句柄；
- 每条通道在默认内联预算内（256 KiB 且 256 帧）同步经 IPC 发送前缀供实时观察与小输出快路径；超出内联预算或 IPC 返回 `overloaded` 时无感切换为 `raw_spill_only`（停止继续向 IPC 灌大块数据，不标流中断，保持控制面畅通），并按单在途节流窗口（默认 25 ms，含首包立即通知与尾批兜底）经控制通道发送轻量的 `command_runner_raw_progress` 已落盘偏移通知，使宿主可在运行期渐进尾随读取原始文件并持续推进实时 observation；`unavailable` 仍按 `runtime_lost` 处理；
- Runner 内部输出帧在单一可信域内只做一次独占 `Uint8Array` 拷贝以脱离 Node 缓冲池，不再在热路径重复执行完整 Zod 解析，控制帧与跨进程入口仍保持严格 schema 校验。

### 6.2 未启用直写时的兼容链路

未携带 `direct_raw_output` 的普通 pipe 或 PTY 仍走原有内联 IPC 路径：系统 pipe callback 到 `accept/offer` 必须同步完成准入，首个 `await` 之后才进入磁盘 I/O。默认 raw writer 预算是每 execution 1,024 events / 4 MiB pending；这不是命令总输出上限。超限后只熔断该 sink 接纳，仍继续读 pipe、计数和结算 terminal。

## 7. 文本投影

### decoder

每条流有自己的 UTF-8/Windows code page decoder，跨 chunk 保留残片，EOF 时仍要 flush decoder。不得把 stdout/stderr 先合并再解码。

### control sequence parser

parser 要处理分块的 CSI、OSC、DCS、CR、LF 和 backspace。OSC/DCS payload 不能无限缓存；不支持的控制序列按有限状态机丢弃或转成稳定文本，不能使用无界字符串 buffer。

### logical line

CR 表示覆盖当前行，LF 提交逻辑行；跨 chunk 的 CRLF 只能提交一次。preview 采用 UTF-16 surrogate 安全边界，head/tail 省略必须明确告诉 Agent。

## 8. PTY screen projection

`PtyScreenProjectionSession` 接口：

```text
write(transcriptBytes)
resize(columns, rows)
snapshot()
finalize(sourceCompletion)
```

snapshot 返回 `screen`、`agentText` 和 `stableText`；finalize 还返回 source completion。`resize` 先做 columns/rows 和 cell budget 校验，失败的操作不能污染共享 operations promise 链。

screen 只允许白名单样式、有限 scrollback 和有界 cell memory。Renderer 不能直接渲染原始 ANSI。

## 9. Host 文本 sink

ToolOutputStore 是 awaitable writer，但系统 pipe 不得直接等待它。host 为 stdout/stderr 各自维护 sink 状态：

```text
accepting → draining → complete
                    └→ incomplete / failed
```

首次 I/O 失败、队列超限或 manifest 发布失败后停止重试，保留共同提交前缀并把 Agent 引用标为 incomplete。raw artifact 完整性和命令终态不被文本 sink 改写。

## 10. Runner/Host 最终期限

- handshake deadline：Utility 必须在有限时间内到达 ready/started；
- hard timeout：命令的 immutable 总期限；
- close deadline：terminal 后 Utility 必须完成 close；
- host final deadline：started 后永久沉默时的最后介入窗口。

这些 timer 必须由 lifecycle owner 统一创建和清理。收到 terminal 后应由 close deadline 负责收尾，不能让 fork 起算的 host final timer 抢先改写真实终因。

## 11. 环境和 launch profile

environment adapter 生成 immutable snapshot：Shell semantics、version、executable、编码、PATH 选择、继承变量和平台 invocation profile。launch adapter 不在运行中重新探测环境。

macOS 标准档只能写对话目录和 launch snapshot 里的 `local_folder`（项目的本地文件夹，没登记时是放定时脚本的保留目录），其他位置只读。
可写范围里会被编辑器、git 或终端自动执行的文件仍然不能改，例如 `.zshrc`、`.vscode/`、`.git/hooks/`、`.git/config`，
否则写进去的内容会在沙箱外运行；代价是标准档不能在里面新建仓库（`git init`、`git clone`、新的工作树和子模块），
已有仓库的提交、合并和切换分支不受影响。
名单来自锁定版本的 SRT。SRT 从宿主进程的启动目录算起：从访达打开的应用是 `/`，所有位置都受保护；开发时是仓库目录，
盖不到对话目录和用户的文件夹。所以 [Seatbelt 规则](./macos/functions/createMacOsSeatbeltLaunch.ts) 按本地文件夹再算一份，不受启动方式影响。
这一份比 SRT 严：SRT 只管子文件夹里这些目录的内容，先在别处写好、再改名或用符号链接换上就能绕过；
这里连目录本身一起管，`.git`、`.claude` 也不能新建或换掉。已知缺口：在对话目录里做好一整个仓库再移进来，规则挡不住。

临时文件只放在对话目录：sandbox 内的命令把 `TMPDIR`、`TMPPREFIX` 指向对话目录下的 `.linnya-tmp/`，让 zsh here document、`mktemp` 等临时写入落在已允许的根内。其他冻结变量不变，写入边界不放宽。系统自带 bash 3.2（`/bin/bash`、`/bin/sh`）的 here document 不读 `TMPDIR`，只在 cwd 位于对话目录内时可用，从其他目录启动仍会失败；只读档不提供临时目录，here document 同样失败。

审计只保存允许的稳定摘要，不保存秘密值。Shell 路径不能由 Agent 传入，Plugin CLI 的 host module resolver 也不能被这个 runtime 复用成任意 package loader。

## 12. 失败分类

| 代码 | 发生阶段 | 行为 |
| --- | --- | --- |
| `environment_unavailable` | spawn 前 | 不创建用户 child，关闭 runtime |
| `sandbox_denied` | spawn 前 | 返回平台拒绝 |
| `launch_payload_too_large` | spawn 前 | 不伪造 exit/drain |
| `launch_failed` | spawn 前 | owner 收口后拒绝 |
| `runtime_lost` | started 后 | 保留已收到输出，终态不可信 |
| `internal_failure` | 任意 | 记录诊断，不暴露 stack |

系统 errno、HRESULT、helper 文案只进入内部诊断；UI/Agent 使用稳定 code。

## 13. 资源释放不变量

释放顺序必须保证：

1. 停止接收新的 control/input；
2. 结束 source output；
3. 等待已接受 byte 的 writer settlement；
4. 等待树为空；
5. 释放 PTY/Job/PGID/Utility；
6. 清理 timer、listener、registry entry 和临时目录。

`Promise.race(timeout, release)` 不能直接返回“释放成功”，否则迟到的 close 会在卡片完成后继续修改磁盘和审计。

## 14. 维护和风险

- 不新增第二个 output writer 或第二个 process owner；
- 不把 queue 放到 ToolOutputStore 内部；
- 不将 raw bytes base64 塞进 Agent result；
- 不在每个平台单独实现一套 terminal state machine；
- 不用 process name、PID 或 taskkill 作为生产归属依据；
- 不在 Electron main 直接加载平台 native/PTY 依赖；
- 不用测试 fake child 的 `exit` 证明 packaged Utility 已正确释放。

## 15. 测试矩阵

- runner：握手、ACK、generation、terminal/close、host final deadline、Utility crash；
- output：双流、UTF-8、CRLF、ANSI、DCS/OSC、慢 sink、4 MiB/1024 budget、前缀恢复；
- PTY：screen、resize budget、write/submit/eof、自然退出和取消；
- environment：GUI PATH、登录探测、Shell 版本、编码和敏感变量；
- platform：macOS process group、Windows Job/native loader、普通用户和外部进程树观察；
- packaged：真实 Electron Utility、runAsNode=false、asar/unpacked 路径、签名发布门。

## 16. 核心文件

| 文件 | 责任 |
| --- | --- |
| `runner/orchestration/createDisposablePipeCommandRun.ts` | pipe 一次性 run |
| `runner/orchestration/createDisposablePtyCommandRun.ts` | PTY 一次性 run |
| `runner/shared/ownedCommandLifecycle.ts` | 终态与 tree/release 协调 |
| `output/functions/createBoundedPipeCommandOutputObservation.ts` | 有界 raw/output observation |
| `output/orchestration/createPipeCommandTextProjectionSession.ts` | decoder→parser→logical line→preview |
| `pty/orchestration/createPtyScreenProjection.ts` | PTY screen session |
| `environment/functions/buildShellEnvironmentSnapshot.ts` | 环境快照 |

App Server 的非交互本地命令通过 [macOS 隔离参数入口](./macos/seatbelt.ts) 准备调用。进程树仍由本地进程运行时持有。仅命令运行器可以从 macos 聚合入口加载 PTY，避免 App Server 提前装载终端原生库。
