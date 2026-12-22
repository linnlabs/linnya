# Changelog

## 0.1.0

- 升级 AI SDK Core 至 `7.1.16`，同步 17 个 `@ai-sdk` 依赖的补丁，包括 Anthropic `4.0.126`、OpenAI `4.0.142`
  和 DeepSeek `3.0.103`。Google 仍固定在 `4.0.94`：`4.0.147` 遇到长输出续传时依然自动追加请求，没有关闭开关。
  各家推理档位的请求体与升级前逐项一致。

- 开发依赖升级到 Linnkit 0.52.1。推理合同不变，peer 在保留 0.49 至 0.51 系列的基础上支持 0.52 系列。

- Host 可声明当前请求的内联图片在调用期间只读。默认 Node 传输按需编码，支持重放 POST。自定义 fetch 继续使用可克隆的 Blob。

- 开发依赖升级到 Linnkit 0.51.6，推理合同保持兼容，peer 同时接受 0.49、0.50 和 0.51 系列。

- 开发依赖升级至 Linnkit 0.50.0。Adapter 使用的推理合同未变，peer 在保留 0.49 系列的基础上支持 0.50 系列。

- 升级 AI SDK Core 至 `7.1.5`、Ollama 至 `4.7.0`，同步各官方 Provider 包的补丁。
  Ollama 原生 codec 支持 `xhigh` 映射为 `think: 'max'`，并上报缓存命中用量。
  Google 仍按单次请求约定固定在 `4.0.94`。

- 升级 AI SDK Core 至 `7.0.189`，同步 17 个 `@ai-sdk` 依赖的补丁，包括 Anthropic `4.0.115`、
  OpenAI `4.0.130` 和 Alibaba `2.0.99`。Google 按单次请求的约定固定在 `4.0.94`。

- 升级 AI SDK Core 至 `7.0.183` 与同批 Provider 补丁（Anthropic `4.0.110`、OpenAI `4.0.125`、xAI `5.0.52` 等）；
  Google 仍保留 `4.0.94`。Anthropic 内部能力目录改为按模型 ID 声明，本 Adapter 读取的兼容投影字段不变；
  OpenAI / xAI Responses 流可接收超过 64 MiB 的单个事件；新增的 step warnings 与 `stoppedBy` 本 Adapter 不消费。

- 升级 AI SDK Core 至 `7.0.179` 与同批 Provider 补丁；Google 仍保留 `4.0.94`。新版流事件中的
  `ping` 心跳与 `steering-message` 不投影为 canonical 输出（本 Adapter 不启用这两项）。

- 接入正式 Linnkit 0.49.0；peer 最低兼容系列改为 0.49。0.49 在每次请求里只附带最近的工具结果图片
  （`toolOutput.imageRetention`），更早的换成文字说明；Provider 行为不变。

- 接入正式 Linnkit 0.48.0；peer 最低兼容系列改为 0.48。0.48 让声明可并行的相邻工具调用同时执行，
  并把断点里的在途调用改为数组 `executingToolCallIds`；Provider 行为不变。

- 接入正式 Linnkit 0.47.0；peer 最低兼容系列改为 0.47。0.47 去掉客户端云端额度兜底与 `billing_mode`，
  不再客户端重试的模型改由 `enable_client_retry: false` 表达；Provider 行为不变。

- 接入正式 Linnkit 0.46.0；peer 最低兼容系列改为 0.46。0.46 让工具上下文带上工具结果接下来交给的模型（`activeModelId`），
  Provider 行为不变。

- 接入正式 Linnkit 0.45.0；peer 最低兼容系列改为 0.45。0.45 让暂停或取消后最多等工具 3 秒，
  Provider 行为不变。

- 接入正式 Linnkit 0.44.0；peer 最低兼容系列改为 0.44。0.44 新增运行中插话端口、插话实时推送与测试场景工具，
  Provider 行为不变。

- 接入正式 Linnkit 0.43.0；peer 最低兼容系列改为 0.43。0.43 只改变等待用户回答后的恢复起点，
  Provider 行为不变。

- 接入正式 Linnkit 0.42.0；peer 最低兼容系列改为 0.42。Provider 不使用已删除的工具图片能力协议，
  行为不变。

- 升级 AI SDK Core 至 `7.0.162` 与同批 Provider 补丁；Google 保留 `4.0.94`，
  因后续版本的 Gemini 4 自动续请求会改变单 attempt 请求边界，需单独审核。
  新增 `interrupted` 的可重试失败与安全诊断投影，保留 Linnkit 的重试预算所有权。

- 接入正式 Linnkit 0.41.0 与 Zod 4 合同；peer 最低兼容系列改为 0.41，
  packed CJS/ESM 与 Provider 两轮工具闭环仍由独立产物验收。

- 将产品失败classifier从共享capability构造依赖移到单次invocation；Host逐次绑定规则，
  避免同一codec并发服务不同连接时串用产品错误语义。删除旧构造字段，不保留双入口；
  SDK仍不持有Host产品身份，trace诊断计数与零SDK重试保持不变。

- 修复响应不完整被误归为不可重试 schema 失败、HTTP200后读取失败误归为 HTTP 错误；
  SDK 校验失败中的已解码 error envelope 只恢复可识别的上游语义，真正不兼容仍停止。
  安全诊断区分 SDK 错误类别与响应数据状态，并在 yield 前记录 canonical 终态；
  使用真实 compatible/DeepSeek codec 与 Host caller 验证重试、取消和失败片段撤回，SDK 保持零重试。

- 升级 AI SDK Core 至 `7.0.140` 与正式 Provider packages，xAI 使用 5.x Responses；
  Google 保留自动长输出续传之前的版本，避免改变单 attempt 请求合同。
  DeepSeek 使用上游原生工具图片实现，删除本地 pnpm patch 与修改声明；协议验收接纳
  Anthropic/MiniMax 的显式 none、Responses 的 strict=false 和 Qwen reasoning 回放。

- 区分模型工具输入错误与真实流生命周期违规：坏 JSON / 非 object 参数按现有 Linnkit
  预算重试；未知 Host 工具且参数为合法 object 时保留调用交工具层 admission，并只消费配对
  SDK validation error，不扩权或追加请求。补齐真实 Ollama/OpenAI codec 验收。
  安全诊断保留有限 invariant 与触发分片类型，主动 abort 不再掩盖原始分类。

- 将 `@ai-sdk/deepseek` 升级到 `3.0.44`，验证 `deepseek-flash` 历史 reasoning 与空 tool delta
  回放；通过精确 pnpm patch 复用上游图片编码，修复 native tool.content 图片被字符串化的问题。
  补齐用户/工具图片、非法格式拒绝、两轮 usage 与 CJS/ESM packed 验收；Host placement 和
  Provider Catalog 仍独立准入，补丁来源、边界、发行条件与退出标准见本 package README。

- 建立可选 Linnkit AI SDK adapter workspace
  package、生产出口、conformance 测试出口和独立构建边界。
- 迁入 canonical request、usage、continuation、failure 和 stream
  reliability 投影。
- 迁入 language stream orchestration、factory registry 与全部 Provider
  conformance，删除 Host 旧 language 执行路径。
- 具体 language
  Provider 依赖、版本与 factory 收口到 package，并按 Provider/capability 拆分独立模块。
- 增加 Host failure classifier 与脱敏 diagnostic
  sink 扩展点，不向通用 adapter 泄漏产品错误语义或日志实现。
- 增加真实 tarball CJS/ESM/DTS import 与两轮 canonical tool round-trip 门禁。
- 增加按 capability 或 npm
  package 选择受影响 conformance 的定向升级命令，并输出脱敏 suite/package 诊断。
- 将 `@ai-sdk/deepseek` 从 `3.0.28` 升级到
  `3.0.29`，接收上游对空字符串 tool-call
  ID 的修复，并以 DeepSeek 定向 conformance、全矩阵和真实 tarball
  smoke 完成首个单 Provider patch 升级演练。
- 将 AI SDK Core 与全部正式 Provider
  package 刷新到 2026-08-27 审核版本；新增官方 `@ai-sdk/zai@3.0.1`、独立
  `zai_chat` capability 和两轮 reasoning/tool/usage
  conformance，Z.AI 不再借用通用 compatible codec。
- 适配 AI SDK 7.0.83 的
  `StreamProviderError`，只按 type、code、status 等安全字段投影流中 Provider 故障，不传播 message 或原始 data，并保持既有 canonical
  failure code 稳定。
- 补齐
  `gpt-6-astra` 的 reasoning 能力准入、ChatGPT Codex reasoning 请求 conformance，
  并把 `response.failed` 的安全 `type/code/reason` 暴露给诊断日志，便于定位 Provider
  400 而不记录请求或响应正文。
- 补齐 MIT 许可证、Node 22
  engines、独立 manifest 和真实制品门禁；package 保持宿主 monorepo 内部、不可发布，Linnkit
  Quickstart 继续保持自包含。
- 将上游 `invalid_prompt` 映射为独立的不可重试
  `provider_invalid_prompt`，不再将其泛化为 `provider_http_400`；该错误不参与切模或 fallback。
