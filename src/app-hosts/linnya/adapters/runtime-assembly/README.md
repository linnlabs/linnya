# Runtime Assembly

Layer: `host-adapter`

这里承载 Linnya backend 默认 runtime 装配入口。

## 功能

- 创建默认 `ModelResolver`
- 创建默认 `LlmCaller`
- 创建默认 `GraphAgentExecutor`
- 创建默认 `LlmNode`
- 把 host 的 `TelemetryPort` / `AuditPort` / tokenizer / `token-accounting` public port 注入 runtime-kernel

## 边界

- 这里负责装配，不负责定义 runtime protocol
- 可依赖 `agent-registry` 的默认模型策略和工具注册
- 不允许把默认实现再回流到 `core/*`
- `GraphAgentExecutor` 只消费 ports；不要在 executor/stage 里直接 import Linnya 的 SQLite、logger、registry 单例

## LLM 重试策略

模型调用重试与整个 run 暂停恢复的跨层关系，统一从 [Conversation 执行恢复规范](../../../../../docs/conversation-platform/13-retry-and-resumption.md) 阅读。本节是默认预算与 caller 装配的详细 owner，不负责产品继续命令。

`createDefaultLlmCaller()` 是默认 root 与 child LLM caller 的唯一配置入口。同模型失败后最多
传输错误自动重试最多6次，输出损坏、限流和其他可重试错误各最多3次；初次请求不算重试。
类别预算独立计数，但同模型混合错误仍共享最多6次的总重试边界，不按类别轮换无限重试。
传输与限流指数等待，基础1500ms、单次本地上限60秒；连续六次传输等待为
1.5/3/6/12/24/48秒，合计94.5秒，另加每次请求本身耗时。更长的明确上游等待不被本地上限缩短。
长时间断网耗尽后沿原生命周期暂停与恢复，不新增Host重试器。Linnkit唯一拥有调度、取消与模型切换；
总真实调用数继续使用框架默认上限8，覆盖重试与已有切模路径，单一固定模型持续传输失败最多调用7次。
不可重试错误、显式禁止客户端重试及取消仍遵守框架原有约束。Provider SDK 保持零自动重试。

配置在 caller 构造时生效，没有运行中的热更新入口。普通 resume 复用已装配的 root caller；
Host 重建后恢复旧 run 仍须通过正式 runtime compatibility 校验，不能绕过框架版本或身份门禁。
行为测试使用真实 npm Linnkit caller 与脚本化 inference port，验证次数、实际等待、失败输出撤回及取消，
不发送外部模型请求。

## 可观察性装配

`createDefaultGraphRuntimeDependencies()` 接收可选：

- `telemetryPort`：供 graph_node / run_lifecycle / llm_call / context_build / context_compaction / tool_call 事件写入宿主 sink
- `auditPort`：供 model.select / model.fallback / context.manager / tool / wait_user 等决策写入审计账本
- `tokenizer` / `tokenCounter`：统一 context 预算估算、LLM telemetry 本地估算和 token ledger

中文备注：可观察性是显式依赖注入，不是全局 recorder。需要扩展落点时，优先包一层 Port adapter。

默认 tokenizer 使用 Linnkit `mergeContextPolicy` 合并后的 framework / Host
`tokenEstimation` 配置创建，并将同一个实例交给 Context Manager 与 Graph。不能空配置创建后
注入：注入实例会接管 Context Manager 的配置，使既有 encoding 退回字符粗估，导致工具预算和
历史整理水位失真。该计数仍标记为本地估算，不冒充 Provider 的真实 usage。

[默认分词器](./defaultTokenizerPort.ts) 由 Graph 和 Flow 的历史用量估算共用。只复用按内容计算的分词结果，
不复用裁剪结果、预算、模型策略、图片估算或已生成的 Prompt。显式注入的实例不进入这份缓存。

默认实例按最近使用顺序保留至多 32,768 条估算，总预算为 800 万字符，每项除键长外再预留 128 字符的索引成本。
命中只调整条目间的双向顺序，避免同一批历史重放时反复删除和插入索引。
这是缓存权重，不能换算为精确的物理内存。单项超过 512,000 字符直接估算。只在接纳时复制键，避免短摘录长期持有整份原文。
默认分词器只看正文及工具调用、调用 ID、助手回放。仅带完成原因等非计数字段的历史与最终请求复用同一条估算，
结构化消息按这些字段的完整内容区分。升级 Linnkit 时要用真实默认分词器复核取值规则。自定义分词器保留模型范围与整条消息的 JSON。
当写入会超过任一上限时，每四个候选项只接纳一个。这样即使按相同顺序反复遍历略超容量的历史，
也能复用部分分词结果。跳过缓存的项照常计算，裁剪、工具开销和遥测仍使用同一套估算规则。

显式 `tokenizer` override 优先于策略中的估算参数；这是 Linnkit 的 port 合同。当前 Host
统一选择默认估算器，单个 Agent 的 `tokenEstimation` 不会重配已注入的实例。若将来需要不同
Agent 的估算器，必须在该 Agent 的 runtime 装配时显式注入，并继续让 Graph / Context Manager
共用实例，不能只改其中一侧或运行时热替换。自动整理的长度阈值与预算仍由 Linnkit 的
context policy 和 prepared model route 决定。

[上下文预算模块回归](./__tests__/customModelContextBudget.integration.test.ts) 使用默认 Agent、
真实完整工具目录和生产 Context Builder 验证：旧 32K 模型携带当前文档时两次短问候不整理；
完整工具历史使 Prompt 越过 80% 水位后，仍会验收摘要、先提交后发布，再调用主模型。
只有模型返回与持久化落点使用测试替身，预算、候选选择、重建和工具定义均走正式实现。
同时覆盖窗口与输出能力均为 1M 的 route：能够正常接纳 Prompt，实际输出额度为最终
Prompt 占用后的剩余窗口，不把模型的最大输出能力当成固定预留。

## 自定义工具装配

Host 提供自定义工具环境时，应一起传入 `toolRuntime` 与从同一 registry 创建的
`toolManager`：前者供模型 schema 和执行定义使用，后者供上下文的可用名称、参数校验与
历史摘要使用。默认环境不传时保持现有全局装配。Child invoker 的默认 LLM node 与
ToolNode 共用传入的完整 `ToolRuntimePort`，不能只替换执行端。若显式覆写 `createLlmNode`
或 `contextBuilder`，调用者负责在该自定义构建器内保持一致。

这些是通用依赖注入口，不是权限沙箱或历史资料过滤。历史实验仍须在自己的 adapter
约束每次执行、资料版本和恢复身份，不能仅凭自定义 schema 声称已隔离。

## 文件树

```text
src/app-hosts/linnya/adapters/runtime-assembly/
├── README.md
└── graphRuntimeFactory.ts
```
