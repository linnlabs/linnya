# Command Runtime Output

## 处理链

该层负责从平台 stream 接收 byte，分别维护 stdout/stderr decoder、sequence 和计数，再生成稳定 logical line、raw artifact 输入和 PTY screen 输入。它不拥有进程、不写最终存储、不决定权限。

```text
stdout / stderr / tty
 → independent decoder
 → bounded ANSI parser
 → CR/line projection
 → raw + text + screen consumers
```

## 关键不变量

- stdout 与 stderr 永远独立解码；不能拼接后再解析。
- decoder EOF 残片仍必须进入 parser；跨 chunk CRLF 要合并。
- OSC/DCS payload 不无限缓存，解析器只保留必要状态。
- 每个切点走 Unicode surrogate 边界函数，head/tail 预算不能切断字符。
- `observedBytes` 与 source sequence 对账，迟到/重复 chunk 不重复计数。

## 背压和失败

accept/offer 只同步入队；慢的 artifact/text sink 在异步阶段处理。队列、preview、事件和单次输出都有上限；sink 熔断后不无限重试。原始 byte 失败、文本失败、屏幕失败分别标记，不能互相改写进程终因。

对于 pipe 模式直写路径，宿主在 `open()` 阶段独占创建 `stdout.bin`/`stderr.bin` 后，可通过可选 `prepareDirectPipeWriteTargets()` 关闭宿主句柄并将路径移交一次性 runner 直写；宿主只在 inline 阶段维护增量 SHA-256 与有界兜底缓存而不重复写盘。封口（`finalizeDirectPipeWrite()`）按盘面 `lstat` 与 runner 结算执行：

- **小输出零二次读盘快路径**：全部字节已 inline 交付、盘面大小匹配且 `sha256` 一致时直接发布 `manifest.json`，不再打开流文件读盘；
- **运行期渐进尾随与溢写尾部单趟核验**：某条流切入 `raw_spill_only` 后，runner 定期通过轻量进度帧（`command_runner_raw_progress`）汇报已落盘偏移，宿主经 `notifyDirectPipeProgress()` 在运行期即以 64 KiB 块背压顺读 `[alreadyProjected .. persisted_bytes)` 延续 SHA-256 并同步推送实时 observation 与文本层；封口时只续读剩余未核验尾部 `[alreadyProjected .. persisted_bytes)`；
- **非自然结束有界收口与崩溃恢复**：自然退出下始终 100% 投影全部字节；取消/超时/宿主结束/失联（`runtime_lost`）时宿主立即停止运行期尾随，继续以纯 64 KiB 顺读完成全量 raw SHA-256 核验，但对尚未投影的溢写尾部施加有界文本预算并诚实标为 `incomplete`，防止取消百 MiB 突发阻塞收口；runner 存储故障（`ENOSPC`/`EACCES`/`EIO` 等）采纳 `[0 .. last_persisted_offset]` 并记录 `first_error`；符号链接、盘面截断或 `sha256` 失配一律 fail-closed 标为 `incomplete`。

## 原始输出持久性与崩溃一致性合同

`createFileCommandOutputArtifactPort` 与 `publishCommandOutputArtifactManifest` 的磁盘持久性级别与 Workspace SQLite（`WAL + synchronous = NORMAL`）对齐：

- **保证进程崩溃一致（process-crash consistency）**：每条执行的 `stdout.bin`/`stderr.bin`（或 PTY `terminal.bin`）以独占文件顺序落盘，封口时先关闭全部流句柄，再将完整 `manifest.json` 写入临时文件并 `close()`，最后通过原子 `rename` 一次性发布为最终 `manifest.json`。
- **manifest-last 与完整性对账**：`manifest.json` 永远最后发布，记录每条流的 `observed_bytes`、`persisted_bytes`、来源完成态与 `sha256`（完整流）。进程崩溃遗留的未封口目录、损坏 manifest 或身份错位目录不会被视为已完成输出，启动维护按 manifest 身份保留而不凭 mtime 猜测删除。
- **不发出逐文件硬件刷盘屏障**：热路径封口不调用逐文件 `FileHandle.sync()`（在 macOS 上对应 `fcntl(F_FULLFSYNC)`），与 Workspace SQLite `WAL + NORMAL` 及无父目录 `fsync` 的整体持久性模型保持一致。

## 测试门禁

覆盖 Unicode/CRLF/ANSI 分块、二进制、空输出、超限、慢 sink、磁盘失败、已保存前缀恢复、terminal 后 drain 和 PTY 屏幕 projection。不要写一个总字符串 helper 来绕过分层。
