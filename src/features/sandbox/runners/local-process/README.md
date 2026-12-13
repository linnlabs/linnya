# Sandbox Local Process Runner

## 组成

该 runner 把 Sandbox request/result mailbox、Electron Utility 和公共 Local Process Runtime 组合起来，只服务 `SandboxService` 注入的一个 runner，不对 Agent 暴露通用命令接口。

```text
SandboxService
 → SandboxRunnerPort
 → mailbox request (atomic)
 → one-shot Utility
 → shared local-process owner (macOS PGID / Windows Job)
 → pinned headless Node + Sandbox Evaluator bundle
 → result_committed (atomic)
 → host strict read
 → process tree cleanup
```

## 生命周期合同

```text
prepared → ready → started → result_committed → terminal → close → tree_empty → release
```

每个 run 有独立目录、token、generation 和 Utility。`result_committed` 只证明结果文件完整提交；Utility/Evaluator 退出、stdout drain、tree empty 和 resource release 仍要分别结算。

mailbox 的外层请求/结果继续使用严格 schema；内部 JSON 值按实际类型一次遍历完成校验与深拷贝，
保留有限数、普通对象、数组和可选字段的准入，拒绝嵌套非 JSON 值。不同字段引用同一输入对象时，
仍生成独立副本。结果在 Evaluator、Utility 和 Host 分别严格重读；不能让递归 union 为每个值构造
无关分支的错误，否则重复校验会被误判为源码执行或冷进程的耗时。此优化不改变进程隔离或 mailbox 协议。

Evaluator launch snapshot 只包含经过 composition root 验证的绝对 `executablePath`、绝对
`entryPath` 和固定环境。`buildSandboxEvaluatorInvocationArgv()` 只追加 Node heap flag、协议版本、
run token 或等待标记和 heap 上限；source、globals 和 capability payload 只能经 mailbox 传递。这里不解析
PATH，不接受用户选择 executable，也不提供 `process.execPath`/GUI Main fallback。

## 延迟交付运行身份

原协议在启动时给出 token 和工作目录。macOS Node Utility 可另带一份仅含固定运行时路径、
入口路径和堆上限的预热参数。它通过同一个进程组 owner 启动空环境的 Evaluator，token 位置传
`--wait-for-start`。此时工作目录为根目录，尚无业务请求，不能读 mailbox 或发控制帧。

Utility 接纳首次 start 后核对入口、环境和堆上限，按本轮 idle 期限计时。Utility ready 只证明父通道
已就绪。进程被杀之后，退出通知和管道错误可能比 start 更晚到达，因此 Utility 此时才向私有 stdin
写一个无身份的 ENQ 字节。等待中的 Evaluator 从 stdout 应答一个 ACK 字节，Utility 校验后才将
token 和绝对目录写入 stdin 并关闭。该应答不转发给 Host，不改变业务帧序列，也不刷新期限。
直接发送启动 JSON 的调用方仍可沿用原协议。先到的取消阻止交付。Evaluator 在 EOF 后校验唯一一条有界消息，
切入本轮私有目录，才按原顺序发 ready、校验请求和堆上限、发 started、执行并提交。
执行期限仍从 started 起算。预热空闲时 owner 结束或父通道断开，仍要等进程树、流和平台资源
结算，此时没有运行身份，不发业务 terminal。预热过程与正式请求共用同一条收口路径。

探测写入失败、应答无效或根进程在交付前异常退出时，Utility 等整树和资源收口后发出
`sandbox_prewarm_failed`，即使此间收到 start 也不再写管道。Host 等待旧 Utility 退出后可以
按原期限现场启动一次。运行身份开始写入后，即使未收到业务 ready 也不能证明用户代码未执行，禁止重放。

### 预热限制

- 堆上限在启动时固定。相邻请求的上限不同时，上一轮预热会作废，下一轮仍要冷启动。
- Host 仅按 `darwin` 启用 Evaluator 预热，Utility 还要求 Node 父通道 `nodeParentSend`。
  两处判断没有相互约束。将来若在 macOS 接回 Electron UtilityProcess，必须同步调整这两处，
  否则 Host 会发起 Utility 无法接受的预热。

## 失败语义

启动前取消、Evaluator 启动失败、mailbox token 错误、结果缺失/损坏、Utility 强杀、通信断开和清理失败都必须保留独立原因。业务计算失败不能被包装成 runtime failure，runtime failure 也不能伪装成 profile 的业务错误。

## 测试

覆盖原子写入/严格读取、迟到帧、重复 generation、结果未提交、输出 drain、取消、超时、Utility 崩溃、目录清理和 macOS/Windows packaged 组合。生产 runner 只能安装一次，缺失或重复安装测试必须 fail-closed。

打包态还必须验证 Node runtime catalog/manifest/LICENSE、目标架构与平台签名，macOS 额外验证
Evaluator 不注册 LaunchServices App 身份，Windows 额外验证 `CREATE_NO_WINDOW`、顶层窗口为空和
Evaluator 整树位于 Job 内。Windows 静态/controller 通过不能替代真实普通用户安装机验收。
