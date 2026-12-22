# Token Accounting Host Adapter

本目录是 Linnya Host 的 token
accounting 实现边界。它把 Linnkit 的 vendor-neutral 账本合同连接到当前模型的单价、run cost 聚合和非 Agent 模型请求的结算。

## 目录职责

- `definitions/`：单次模型请求的结算事实与运行账本状态。
- `functions/`：按真实用量和单价计算费用。
- `orchestration/`：child-run cost telemetry 的窄适配，以及非 Agent 模型请求共用的结算。
- `collectors/`：run/child-run token cost 聚合与 `one_shot_usage` 写入。
- `index.ts`：唯一公开入口；调用方不得导入内部文件。

## 负责与不负责

本模块负责：

- 聚合 run/child-run token ledger，并在任一 actual usage 缺价时保持 cost
  unknown。
- 对话运行通过 `agent_run_costs` 保存最小累计账本与父子关联。无对话的[独立运行](../flow/README.md#21-无对话的独立运行)使用 `standalone_agent_run_costs`，外键指向独立登记表。装配时按 RunRegistry 的实际归属选择账本，两者共享计价、持久化与释放规则，不依赖可关闭的 Audit 或短期 Telemetry。
  checkpoint 提交前执行账本持久屏障；重启恢复累计用量，继续不重置。崩溃时未报告 usage
  的 LLM attempt 按 execution 身份只标记一次不确定性，不能补成 0 或伪造厂商费用。

不属于 Agent 运行的模型请求共用 `one_shot_usage`，由本模块的 schema provider 建立。写入方是[一次性调用](../../application/one-shot-generation/README.md)、[推理适配器](../inference/README.md)的文字、向量与重排端口，以及[图片](../image-generation/README.md)、[文档识别](../document-ocr/README.md)和[转写](../../../../features/transcription/README.md)的受管端口。用途是调用方报告的名称，`unspecified` 表示旧插件的请求没有带用途。按请求开始的本地日期、用途和模型原子累加成功、失败、取消、普通输入、输出、缓存读写与思考 token。每次重试独立计入。费用与运行账共用 `computeActualCostUsd`，只累计可计价的实际美元金额。未上报、估算或缺价的请求增加 `unpriced_calls`，全部未计价时 `known_cost_usd` 为空。表中不含正文、文档身份或逐条请求记录。

这些请求共用一套结算，从外到内分三层，新增能力时选最外面合适的一层：

- `runMeteredProviderCall`：向量、重排、图片和文档识别使用。出站诊断快照和用量在同一处开始和结束。适配器先完成模型、凭据和路由检查再调用它，因此走到这里就是一次实际请求，不需要再判断请求算不算发出。
- `runMeteredModelCall`：受管文字端口和转写使用。负责计时、结算一次，写账失败时改为抛出该能力自己的不可重试错误。文字请求的诊断由推理端口自己写，转写没有出站诊断快照。
- `createModelCallSettlement`：每次请求记一次用量并写一行日志。一次性调用自己负责重试，直接使用这一层。

三层都不重试，也不接触提示词、输入文件或供应商响应。

本模块不负责：

- Provider 推理、stream、response usage provenance 投影或模型切换。
- 上下文截断规则、本地 tokenizer、canonical ledger 数学和价格计算规则。
- 发送前的用量估算与换算。那是 [Runtime Assembly](../runtime-assembly/README.md) 和 Linnkit Graph 的职责，不从这里取样本。
- 长期 telemetry 存储、UI 展示或 Cloud 网关实现。

最小恢复账本只含计数、价格可信度和关联，不保存 prompt/response/stream；随 run 删除级联清理。
账本条目只并入累计合计（`tokenLedgerAggregate`）并记下条目 ID，不保存逐条上下文分项：每次 context build 都会重复整份上下文的分项，逐条保存会让长运行的账本随调用次数平方增长（v70 前开发库单行最大 19.4MB）。
它不是永久诊断平台，也没有新增产品费用硬限制。

AI SDK 的单 step raw usage projector 属于 `adapters/inference`；Linnkit 的 token
contracts、ledger 与纯聚合继续属于 Linnkit。已删除的旧 Provider codec 不能作为 usage fallback 被恢复。
