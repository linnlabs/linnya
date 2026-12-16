# Disposable Command Runner Runtime

## 1. 责任

该 adapter 负责一次 command execution 的 prepared runtime、Electron Utility transport 和 host lifecycle。它将 Main 的 runner port 接到 Utility 内的 disposable runner，再由公共 local-process runtime 管理真实 Shell/PTY 进程树。

它不决定权限、不解析 Shell、不保存长期 registry，也不把 Utility child 的 `'exit'` 直接当成执行完成。

## 2. 组成

```text
runner-runtime/
├── definitions/
│   ├── disposablePipeCommandPreparedRuntime.ts
│   ├── disposablePtyCommandPreparedRuntime.ts
│   └── prewarmedCommandRunnerProcessPort.ts
├── orchestration/
│   ├── createDisposablePipeCommandPreparedRuntime.ts
│   ├── createDisposablePtyCommandPreparedRuntime.ts
│   └── createPrewarmedCommandRunnerProcessPort.ts
└── shared/
    ├── deferred.ts
    ├── disposableRunnerHostLifecycle.ts
    ├── positiveSafeInteger.ts
    └── singleSlotWarmCarrier.ts
```

主线是 `prepare → start → observe → request stop → close → release`。prepare 阶段只能建立内存合同和身份，不得打开业务子进程或发送命令请求；`createPrewarmedCommandRunnerProcessPort` 可在装饰器内维护至多 1 个仅含宿主级静态事实的空白 runner 载体，领取时才切换 handlers 并由 `startRunner()` 起算握手期限。

### 2.1 单槽空白预热装饰器

`createPrewarmedCommandRunnerProcessPort(inner)` 对 `disposableRunnerHostLifecycle` 零侵入：

- 备用载体在 `fork` 时挂载中继 handlers，`claim` 时再切换为真实命令 handlers；未领取期间任何消息/退出/断连均直接退役，不透传给后续命令。
- 预热载体收到单次内部 `command_runner_ready` 帧后转入 `ready` 并启动空闲退役定时（默认 120s）；超时未 `ready`（默认 10s）直接退役且不循环拉起。无论在 `ready` 前还是 `booting` 领取后到达，池子均消费该内部帧，绝不进入 `acceptMessage`。
- 空闲期持续排空 `stderr`（限长旁路观察或丢弃），避免写满管道或污染下一条命令。
- 严格不可重发边界：仅在调用 `send(startRequest)` 之前确认备用载体死亡时回退现场冷 `fork`；一旦发起 `send`，载体死亡必须失败本次执行，绝不重发。
- 支持 `warmUp()`（如流式输出 `shell` 工具调用时提前触发）、领取后可配置补位（默认 `on_claim`），以及 `dispose()` 在关机时退役并等待全部备用载体退出。

## 3. 身份和消息

每次运行有 execution identity、runner generation 和 interaction id。所有 `started`、stdout/stderr、PTY screen、terminal、close/ack 消息都先校验 identity、generation、sequence，再交给 output/owner。

迟到、重复、错误 generation 的消息必须丢弃，不得因为内容看起来合理就接受。ACK pending、输出队列和观察计数必须有界。

## 4. 五事实终态

执行最终结果至少由以下事实共同组成：

1. process exit：根进程退出原因和退出码。
2. output drain：stdout/stderr/PTY 已读完，或明确超时/失败。
3. tree cleanup：整棵进程树已经不存在。
4. resource release：PGID/Job/PTY/Utility/native 资源已释放。
5. durable settlement：审计、卡片和 output manifest 已写入或标记 incomplete。

任何一个事实尚未确定，都不能返回“已完成”。terminal cause 一旦确定，迟到的 hard timeout、close 或 owner end 不能改写它；只能补充 cleanup failure。

## 5. 期限和取消

initial handshake、hard timeout、close deadline、drain deadline、owner end 各有语义，不能使用一个模糊 timer。收到 `started` 后再计算运行期限；收到 terminal 后由 close/drain deadline 负责收尾。取消是请求停止，不是立即报告成功。

## 6. 资源释放

正常完成、取消、超时、通信断开、Helper 启动失败和 App 退出都必须走同一 lifecycle。禁止引入 `taskkill`、`pkill` 等不带 owner 语义的兜底；平台整树清理由 local-process runtime 提供。

## 7. 测试门禁

覆盖握手慢、ACK 丢失、terminal/close 乱序、hard timeout、cancel、Utility 崩溃、root exit 但孙进程存活、输出未读完、结果缺失和重复消息。fake child 只能验证状态机；至少一条 packaged Electron Utility 冒烟测试验证真实组合。
