# Image Generation Host Adapter

这里是 Linnya Host 对 `ImageGenerationPort` 的唯一 Provider 实现边界。Model
Catalog 提供已准入的 `image_generation_route`、模型约束和 credential
reference；本模块通过共享 model-request-auth 解析本次凭据，选择唯一 AI SDK
capability、写安全 outbound diagnostics，并把结果投影为 Provider-neutral 图片字节。

## 负责与不负责

负责：

- 校验模型、typed route 与 route 声明的认证档（`none`/`bearer`/`api_key`），并透传 credential
  owner 的附属身份头；
- 在 Provider 调用前执行 domain 形状 preflight（尺寸或宽高比）；
- 按 `capability_id` 从唯一对照表 `registry/createAiSdkImageModel.ts` 取官方 AI SDK image model，
  再统一调用 AI SDK `generateImage`；
- 固定 `maxRetries: 0`；单次张数由官方 package 的模型声明决定，只有通用兼容接口按 route 的
  `max_images_per_call` 拆批；
- 参考图统一放进 `prompt.images`，各家落到 multipart、JSON 引用还是 generateContent part 由 package 决定；
- 通用兼容接口强制 `b64_json`；把 AI SDK `GeneratedFile` 投影为字节；
- 通过 `describeImageGenerationModel` 告诉工具层当前模型接尺寸还是宽高比、能否带参考图；
- 写入不含 prompt、credential、base URL、Provider body 的安全诊断快照；
- Provider 调用失败（用户取消除外）时写一条诊断日志：安全分类，加上 Provider 拒绝（HTTP ≥ 400）时
  `@linnlabs/linnkit-provider-ai-sdk` 脱敏限长的说明 `provider_error_excerpt`，与文字推理同一规则。
  说明可能回显请求原文，所以只进日志，不进诊断快照、失败合同和界面；
- 把 SDK/transport 错误收敛为稳定 Image Generation failure；
- 按请求的用途记用量。业务使用 `createMeteredImageGenerationPort(db)`，一次请求多张图只记一次，没有
  token 用量时计入未计价次数。结算规则见 [Token Accounting](../token-accounting/README.md)，
  `createImageGenerationPort` 只在本目录创建。

不负责：

- 模型用途选择、Agent 重试/降级或工具参数展示；
- 图片 MIME/尺寸的最终媒体识别、文件命名和落盘；
- Assets claim、conversation locator 或 Renderer metadata；
- ASR、Embedding、Reranking 或 Language capability。

## Provider 接入规则

对照表与语言侧 `@linnlabs/linnkit-provider-ai-sdk` 的 factory registry 同一写法，四项 capability：

| capability | package | 形状 | 用在哪 |
| --- | --- | --- | --- |
| `ai-sdk:openai-compatible-image-generation` | `@ai-sdk/openai-compatible` | 尺寸（含原生 `2K/4K`） | 自定义 API、ChatGPT 订阅 |
| `ai-sdk:openai-image-generation` | `@ai-sdk/openai` | 尺寸 | 正式 OpenAI API |
| `ai-sdk:google-image-generation` | `@ai-sdk/google`（只支持 `gemini-` 模型） | 宽高比 | 正式 Google Gemini |
| `ai-sdk:xai-image-generation` | `@ai-sdk/xai` | 宽高比 | 正式 xAI |

`@ai-sdk/openai`、`@ai-sdk/google`、`@ai-sdk/xai` 同时是语言 adapter package
（`@linnlabs/linnkit-provider-ai-sdk`）的依赖；生图只在上面这张对照表里导入它们（`@ai-sdk/openai` 另由[语音转写](../transcription/README.md)使用），根
`package.json` 声明的版本必须与 adapter package 相同，升级时两边一起改（`guard:provider-package-boundary`
检查导入位置与版本一致）。

`endpoint_id` 作为本次 AI SDK 实例的 endpoint identity，但不允许反向决定 capability。
兼容接口的原生 `2K/4K` 尺寸通过 provider options 进入 SDK codec，`WxH` 使用 AI SDK 标准 size；
兼容接口响应必须是 `b64_json`，不接受 URL 回退。尺寸/宽高比的可选值是 route profile 的协议事实
（`IMAGE_GENERATION_ROUTE_PROFILE_CONSTRAINTS`），注册正式 Provider 模型时写进模型约束，不按模型维护。

参考图能力只认上游 package 的明确声明：AI SDK 约定 `supportsFileInputs === true` 才算支持，
`undefined` 是没声明，工具就不暴露 `images`。已知缺口：`@ai-sdk/google` 的参考图清单只列 preview
ID，models.dev 收录的正式版 `gemini-3-pro-image` 等因此暂不暴露参考图；带 Key 实测通过后，用 AI SDK
官方 `wrapImageModel` 的 `overrideSupportsFileInputs` 做最小补充，并写明来源与删除条件。

图片 adapter 不直接调用
`ModelCatalog.resolveCredential()`。环境变量、加密 secret 和 Provider account OAuth 都由共享的
`ModelRequestCredentialResolver` 解析。ChatGPT 账号图片请求会携带 bearer、
`chatgpt-account-id` 和 `originator`；Responses 专属 `OpenAI-Beta`
不属于账号身份，因此不会进入图片请求。

新增 Provider 时优先增加官方 AI SDK Provider
package 或新的窄 capability。若 Provider 请求长期要求删除/重写 SDK
body 字段、接管响应 codec 或维护厚 middleware，说明它不属于当前 surface；不得把补丁塞进通用 capability。

## 测试门禁

受控 HTTP 测试必须覆盖每个 capability 的 endpoint、认证头、请求体、尺寸或宽高比、参考图编码、`n`
拆分、返回字节、单 attempt 零重试和错误脱敏。Port 测试必须覆盖 route/credential、尺寸准入、结果不变量和安全诊断。真实密钥 smoke 是部署补充验证，不替代离线 conformance。
