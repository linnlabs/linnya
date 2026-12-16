# Command Runner

## 责任

runner 是一次性 Utility 侧实现。它接收已经冻结的 launch snapshot，启动平台 owned process，消费 pipe/PTY 输出，并报告 `started`、output settlement、`terminal`、`close` 和 resource release 事实。

通用 Utility 入口与分平台入口都只构造平台 launchers，传输、ACK、未捕获 rejection 与退出收口统一由 `entry/startUtilityCommandRunnerProcess.ts` 完成。

它不知道用户选择的权限档位、不写审计数据库、不保存完整模型文本，也不能自行决定“审批后是否允许”。

## 身份合同

每次 run 有 execution identity、owner binding、runner generation 和 protocol version。每条 request/event 都必须验证 identity、generation、interaction id 和 sequence；错误或迟到帧只能丢弃，不能尝试“猜测恢复”。

## 启动和结束

```text
prepared (no OS resource)
 → utility ready
 → platform owner started
 → output chunks / interaction results
 → process exit
 → output drain
 → tree empty
 → resource release
 → close
```

process exit 不是终态。若 Helper 根进程退出而孙进程仍存活，必须继续整树清理；输出尚未排空时不能丢弃已经产生的字节。

平台启动失败的诊断只包含分类、原生阶段和系统错误码，不记录原始 error message、路径、命令或环境值。诊断独立于 command output 与持久化终态；测试入口可显式收集 runner diagnostic port，不能依赖模型结果还原底层错误。

## 背压和容量

IPC handler 到 output `accept/offer` 必须同步完成入队，第一个 `await` 之后才能碰磁盘或解析器。双流、事件队列、ACK pending、head/tail 和 PTY screen 都必须有界；未启用直写时慢 sink 不能堵住 Utility 的 pipe。

当 pipe 启动请求携带宿主私有 `direct_raw_output` 时，runner 延迟校验并打开宿主预创建的空常规文件（拒绝符号链接，不传 `O_CREAT`，POSIX 使用 `O_NOFOLLOW`），在有界写盘队列（默认 512 KiB 暂停 / 256 KiB 恢复）上驱动子进程 pipe 背压并同步维护增量 SHA-256；前缀内联预算（默认每通道 256 KiB / 256 帧）之外切换为 `raw_spill_only` 并按 25 ms 节流发送 `command_runner_raw_progress` 单调已落盘偏移（小输出零发送，严格排在同流全部内联帧之后且先于 `terminal`），磁盘写入失败后立即关闭句柄并恢复 pipe 排空。取消与 hard timeout 始终优先终止进程树，绝不因暂停的 pipe 阻塞停止流程。

## 测试门禁

覆盖 ACK、generation、乱序消息、双 EOF、root exit、tree empty、输出 drain、cancel、hard timeout、Utility 崩溃、resource release 失败、直写原始文件（大突发、0 字节延迟跳过、符号链接拒绝、磁盘失败分类、背压暂停期间即时取消）、transport 单拷贝去重和真实平台 owner 组合。
