# Transcription Host Adapter

实现 [Transcription](../../../../features/transcription/README.md) 的 `TranscriptionPort`。业务使用 `createMeteredTranscriptionPort(db)`，一次调用就是一次供应商请求，录音的切分、合并与重试都不在这里。

## 负责与不负责

负责：

- 选模型：调用方指定的模型优先，否则按 `TRANSCRIPTION_MODEL_POLICY` 取目录里第一个支持 `audio_transcription` 的模型；
- 读取模型的 `transcription_route` 与凭据，缺少任何一项都在请求前报错，不计用量；
- 按 `capability_id` 选官方 AI SDK package，固定 `maxRetries: 0`，把结果投影为文字、语言、时长和句子级时间；
- 用 `classifyAiSdkFailure` 归类失败，抛出 `TranscriptionFailure`。错误和日志都不含供应商的原文；
- 按用途记用量，结算规则见 [Token Accounting](../token-accounting/README.md)。

不负责：录音解码、切分与合并，展示格式，进度事件，以及转写模型的添加（归 [Custom API onboarding](../../application/custom-api-onboarding/README.md)）。

## 支持的接口

| capability | package | 请求 | 时间 |
| --- | --- | --- | --- |
| `ai-sdk:openai-transcription` | `@ai-sdk/openai` | `/audio/transcriptions` | 由上游的模型表决定，目前 `whisper-1` 和 `gpt-4o-transcribe-diarize` 返回句子级时间 |
| `ai-sdk:alibaba-transcription` | `@ai-sdk/alibaba` | 百炼兼容模式的 `/chat/completions`，录音作为 `input_audio` | 不返回 |

两个 package 同时是语言 adapter package 的依赖，根 `package.json` 声明的版本必须与它相同，由 `guard:provider-package-boundary` 检查。

以下是有意不做的，改之前先看原因：

- **不指定返回格式。** 各模型支持的格式不同，请求了不支持的格式会被拒绝。上游按模型名维护这张表，它不认识的名字（例如第三方服务的 `whisper-large-v3`）按服务默认返回文字，没有句子级时间，长录音改用文本对齐合并。`responseFormat` 选项可以强制要求时间，但 package 会逐项校验返回字段，不少自建服务缺字段，强制后整次转写都会失败。
- **不指定语言和提示词。** `gpt-transcribe` 不接受单一语言参数，固定中文也会把其他语种的录音识别错。语言由模型判断，服务返回时交给长录音合并使用。
- **不接百炼的原生接口。** 官方 package 只覆盖兼容模式，因此只有原生接口的 `qwen-audio-3.x-asr-flash` 暂不支持。

接口依据：[OpenAI Audio API](https://platform.openai.com/docs/api-reference/audio/createTranscription)、[百炼语音识别](https://help.aliyun.com/zh/model-studio/qwen-asr-api-reference)。

## 接入新的供应商

1. 查 [AI SDK 的转写能力](https://ai-sdk.dev/docs/ai-sdk-core/transcription)有没有它的官方 package。没有时先提方案，不直接手写协议。
2. 在 `@app/schemas/transcription` 增加 route 与 capability，在模型目录登记 endpoint profile。
3. 在 `capabilities/ai-sdk/orchestration/transcribeWithAiSdk.ts` 增加一个分支，并在 `guard:provider-package-boundary` 登记 package。
4. 用受控 HTTP 服务验证请求地址、鉴权、单次请求和结果投影，不依赖真实密钥。
