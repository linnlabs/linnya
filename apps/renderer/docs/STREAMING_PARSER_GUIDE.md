# Markdown 流式解析与编辑器投影

## 1. 文档定位

本文档记录编辑器 AI 写作的 Markdown 流式链路，用于维护流式消费、WASM 解析和 Tiptap 插入行为。

AI 写作属于一次性调用，不是 Agent 运行。两类调用的区分、入口与登记要求见[AI 调用规范](../../../docs/development/ai-calls.md)。对话消息由 conversation domain 投影为消息时间线，不经过本文的解析器。

## 2. 当前数据流

```text
模型文字端口
  -> App Host 一次性执行器
  -> POST /api/v1/ai/one-shot 的 SSE 响应
  -> Renderer streamOneShot
  -> useStreamingHandlers
  -> parser-wasm StreamingParser
  -> queueProcessor
  -> Tiptap / ProseMirror transaction
```

各层职责如下：

| 边界 | 权威实现 | 职责 |
| --- | --- | --- |
| 一次性执行 | [`one-shot-generation`](../../../src/app-hosts/linnya/application/one-shot-generation/README.md) | 组装提示词、请求模型、有限重试与用量记录，不解析 Markdown |
| 事件合同 | [`wire.ts`](../../../packages/schemas/src/one-shot-generation/wire.ts) | 定义一次性调用的流式事件与失败信息 |
| Renderer 传输 | [`oneShotGeneration.ts`](../app/model-inference/orchestration/oneShotGeneration.ts)（共用 [`readServerSentEventFrames.ts`](../app/model-inference/orchestration/readServerSentEventFrames.ts)） | 解析 SSE frame，按事件类型分发 |
| 流式会话编排 | [`useStreamingHandlers.ts`](../domains/editor/services/useStreamingHandlers.ts) | 投递分片、finalize 解析器，并把 block event 交给编辑器；解析器由 `useAiWritingController.ts` 在请求前初始化 |
| Markdown 解析 | [`markdownService.js`](../shared/services/markdownService.js) 与 [`parser-wasm`](../../../packages/parser-wasm) | 按顺序缓冲 chunk，产生 `BlockEvent[]` |
| 编辑器投影 | [`queueProcessor.js`](../domains/editor/extensions/clipboard/markdown/streaming/queueProcessor.js) | 将 `BlockEvent` 投影为 ProseMirror 节点并提交事务 |

## 3. 跨层合同

### 3.1 后端只发送原始文本分片

一次性执行器按顺序转发模型输出，不识别 Markdown 区块，也不创建 ProseMirror 节点。

增量正文以 `delta` 事件发送，其 `text` 是未经区块投影的 Markdown 片段；Renderer 不应从 transport 分包边界推断段落、代码块或公式边界。交付正文后若生成失败，保留已写入的文字，不自动重试。

### 3.2 WASM 解析器拥有 Markdown 区块语义

`StreamingParser` 在一次生成会话内保持缓冲状态，将任意大小的文本 chunk 组装成 `BlockEvent`。现行块类型由 [`model.rs`](../../../packages/parser-wasm/src/model.rs) 定义，包括：

- `BaseBlock`
- `HeadingBlock`
- `CodeBlock`
- `QuoteBlock`
- `ListItemBlock`
- `HorizontalRuleBlock`
- `LatexBlock`
- `TableBlock`

`structured_content` 承载行内文本、mark 和行内扩展节点；`raw_content_fallback` 承载代码、公式或无法结构化时的原始内容。表格等块级结构通过 `attrs` 携带。

### 3.3 同一解析器实例必须串行调用

`markdownService.js` 用 Promise 链串行化 `process_chunk()` 和 `finalize_parsing()`。这是正确性合同，不是可选优化：

- 不同 chunk 不得并发进入同一实例。
- finalize 必须在已投递的 chunk 之后执行。
- 队列在投递时绑定解析实例。分片结尾的 UTF-16 高代理项留到下一片配对后再传给 WASM，避免跨片字符被替换。HTML 原文块与一次性解析共用同一套分块规则。
- finalize 开始后，全局 active parser 引用必须清空，新 chunk 不得落到旧会话。
- 完整 Markdown 一次性解析要创建独立 parser，不得复用 AI 流式会话的 active parser。

### 3.4 编辑器层只消费 `BlockEvent`

`queueProcessor` 根据 `block_type`、`structured_content`、`raw_content_fallback` 和结构化 `attrs` 构建编辑器节点。它还拥有首块插入位置、空 BaseBlock 填充、流结束状态和异常关闭投影。

不应把这些编辑器语义上移到 App Host，也不应让 SSE client 直接操作 ProseMirror transaction。

## 4. 会话生命周期

1. 开始生成前，`initializeNewStreamingParser()` 创建新实例并重置串行队列。
2. Renderer 每收到一个 `delta`，就把 `text` 交给 `processChunkWithStreamingParser()`。
3. 解析器只在识别出完整块时返回 `BlockEvent[]`；空数组是正常中间状态。
4. `useStreamingHandlers` 取得最新编辑器插件状态，再将事件交给 `processQueue()`。
5. 成功结束、显式错误或连接异常关闭都要 finalize 剩余缓冲，然后以对应原因结算 StreamingMarkdown 插件状态。

写作控制器在请求结束时统一收尾，解析器只结算一次。

## 5. 响应性约束

流式显示是用户感知写作进度的热路径，但不得用高频小事务换取“更流式”的表象。

- App Host 不解析 Markdown，避免把文本 CPU 工作放进 Desktop Main 事件循环。
- Renderer 保持 chunk 顺序，但不应根据网络分包数量无界增加 ProseMirror transaction。
- 对超高频输入做批处理时，必须保持首块插入、顺序、取消、错误和最终光标语义。
- 性能验证要同时观察 chunk 到达延迟、WASM 解析耗时、transaction 数量、Renderer long task 和 input-to-paint，不能只看总生成时间。

## 6. 修改门禁

修改该链路时至少要验证：

- 一次性执行器与路由的流式事件测试。
- `streamOneShot` 的 frame 拆分、事件分发和终态判断。
- `useStreamingHandlers` 的成功、错误、异常关闭收尾。
- `parser-wasm` 的 chunk 边界、代码块、LaTeX、列表和表格用例。
- `queueProcessor` 的首块位置、连续块顺序、finalize 和异常状态。
- 真实编辑器中的输入、选择、滚动、光标和撤销行为零回归。

若修改 SSE 事件名、`BlockEvent` 字段或 ProseMirror 映射，必须同步修改共享合同、Rust 模型、Renderer 类型声明和上述测试，禁止在消费端增加无语义 fallback 掩盖合同不一致。
