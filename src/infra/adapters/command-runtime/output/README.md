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

## 原始输出持久性与崩溃一致性合同

`createFileCommandOutputArtifactPort` 与 `publishCommandOutputArtifactManifest` 的磁盘持久性级别与 Workspace SQLite（`WAL + synchronous = NORMAL`）对齐：

- **保证进程崩溃一致（process-crash consistency）**：每条执行的 `stdout.bin`/`stderr.bin`（或 PTY `terminal.bin`）以独占文件顺序落盘，封口时先关闭全部流句柄，再将完整 `manifest.json` 写入临时文件并 `close()`，最后通过原子 `rename` 一次性发布为最终 `manifest.json`。
- **manifest-last 与完整性对账**：`manifest.json` 永远最后发布，记录每条流的 `observed_bytes`、`persisted_bytes`、来源完成态与 `sha256`（完整流）。进程崩溃遗留的未封口目录、损坏 manifest 或身份错位目录不会被视为已完成输出，启动维护按 manifest 身份保留而不凭 mtime 猜测删除。
- **不发出逐文件硬件刷盘屏障**：热路径封口不调用逐文件 `FileHandle.sync()`（在 macOS 上对应 `fcntl(F_FULLFSYNC)`），与 Workspace SQLite `WAL + NORMAL` 及无父目录 `fsync` 的整体持久性模型保持一致。

## 测试门禁

覆盖 Unicode/CRLF/ANSI 分块、二进制、空输出、超限、慢 sink、磁盘失败、已保存前缀恢复、terminal 后 drain 和 PTY 屏幕 projection。不要写一个总字符串 helper 来绕过分层。
