# 后端基础能力层：`src/core/`

Layer: `residual shared backend utilities`

`src/core/` 已不再承载 Agent runtime 的主链实现、bridge 或近代码测试。

Agent 主链的归属：

- 运行框架由独立发布的 `@linnlabs/linnkit` 提供，源码不在本仓。
- Linnya 侧的装配、Agent 定义与运行测试在 [`src/app-hosts/linnya`](../app-hosts/linnya/README.md)。

## 当前保留内容

`src/core/` 现在只保留仍有真实 owner 语义、且尚未完成 domain-first 迁移的后端能力：

- `src/core/invoke-request.types.ts`
- `src/core/di/ServiceRegistry.ts`

宽 `AIEngine`、Provider stream 再解析的 `StreamProcessor` 和旧 chat 类型已删除。文本生成、Embedding、Reranking、OCR 与 ASR 分别通过自己的窄 port 进入 App Host capability，不允许在 `core/` 重建总引擎。

图片生成也已迁移到 `src/domains/image-generation` 的窄 port、Linnya Host AI SDK adapter 与 app-level publication workflow；旧全局引擎和 Provider 专用 adapter 已删除。

## 已完成收口

以下旧子树已完成迁移并删除旧目录源码/测试容器：

- `src/core/graph-engine/*`
- `src/core/execution/*`
- `src/core/events/*`
- `src/core/llm/*`

## 现在该看哪里

- 需要请求 AI 模型：先看 [AI 调用规范](../../docs/development/ai-calls.md)。
- 改 Agent 定义：[Agent Registry](../app-hosts/linnya/agent-registry/README.md)。
- 改 Agent 运行流程：[Flow](../app-hosts/linnya/adapters/flow/README.md)。

## 开发注意事项

1. 不要把新的 Agent 逻辑再放回 `src/core/*`。
2. 只有当能力确实不属于 Agent 框架或 app-host 时，才应继续留在 `src/core/*`。
3. 若未来继续抽 shared layer，应从 `src/app-hosts/linnya/*` 的边界做提炼，而不是回退到旧 `core/*` 目录。
