# Text Diff Core

`@linnya/text-diff-core` 是仓库里纯文本与行级 Unified Diff 的共享内核，不依赖 Node 内置模块、DOM 或 Electron，可供 Backend、Renderer、Worker 与插件共用。

## 边界

- **只做纯文本 Diff**：包含行级 unified diff（`computeUnifiedLineDiff`）与字符级片段对比（`computePlainTextDiff` / `computeDiffStats`）。
- **不做存储增量编解码**：Slides 的 10 ms 持久化补丁编解码与 Canvas 的反向字段逆增量仍归各自领域模块，不迁入本包。

## 输入预算与换行口径

- 默认单侧输入上限：`2 MiB` UTF-8 字节（`DEFAULT_TEXT_DIFF_MAX_INPUT_BYTES`）与 `40,000` 行（`DEFAULT_TEXT_DIFF_MAX_INPUT_LINES`，避开 `diff-match-patch` 的 `65,535` 唯一行阈值）。
- 默认计算超时：`1.0` 秒（`DEFAULT_TEXT_DIFF_TIMEOUT_SECONDS`）。
- 行尾策略 `lineEndingPolicy`：
  - `'normalize'`（默认）：先把 `\r\n` 与 `\r` 统一成 `\n`，仅保留实质文本变化，并在统计中记录 `lineEndingChanged` 与 `normalizedLineEndings`。
  - `'preserve'`：保留原始 `\r`，使 CRLF 与 LF 差异在 diff 中显式可见。
- 文件末尾换行：遵循 GNU unified diff 约定，缺失末尾换行的最后一行后附 `\ No newline at end of file`，确保 `x` 与 `x\n` 正反可区分且可逆。
