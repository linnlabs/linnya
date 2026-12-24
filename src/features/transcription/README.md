# Transcription Feature

`features/transcription` 是音频转写的业务 owner。它负责短音频格式化，以及长音频的解码、切分、逐段转写、合并和进度编排。选模型、请求供应商和记用量由宿主的 [Transcription Host Adapter](../../app-hosts/linnya/adapters/transcription/README.md) 实现，本模块只依赖自己定义的 `TranscriptionPort`。

## 目录

```text
src/features/transcription/
├── audio-preprocessing/      # 解码、重采样与切分编排
├── definitions/              # feature 公共合同与稳定错误
├── routes/                   # Electron backend 路由入口
├── longAudioTranscriptionService.ts
├── transcriptionService.ts
└── index.ts                  # 唯一公共入口
```

现有 `transcriptionMerger.ts`、`utils/` 和部分顶层定义仍是早期布局。后续修改它们时应按职责迁到 `definitions/`、`functions/` 或 `orchestration/`，不能再新增同类顶层文件，也不能新建 `utils`、`manager`、`common`。

## 职责边界

| 模块 | 负责 | 不负责 |
|---|---|---|
| `definitions/transcriptionPort` | vendor-neutral 输入、输出和 port 合同 | SDK 类型、凭据、HTTP 响应、用量表 |
| `transcriptionService` | 短音频请求和展示格式编排 | 读取 Model Catalog、识别 Provider |
| `longAudioTranscriptionService` | 预处理、逐段调用 port、合并、进度和临时文件生命周期 | 供应商协议与默认选模 |
| `audio-preprocessing/` | 音频解码、重采样与切分编排 | ASR 请求和文本规则 |
| 合并/去重 functions | 片段重叠、时间戳和 ASR 幻觉处理 | 网络调用和状态持久化 |

依赖方向固定为：route / app composition → service → `TranscriptionPort` / pure functions。宿主适配器消费本模块的合同，本模块不得反向依赖宿主适配器、供应商 SDK 或 Model Catalog。

## 模型与协议

- 用户在设置“文件识别 → 语音识别”里添加转写模型，写入由 [Custom API onboarding](../../app-hosts/linnya/application/custom-api-onboarding/README.md) 完成。
- 默认模型、支持的接口、返回格式与错误归类归宿主适配器，见它的 [README](../../app-hosts/linnya/adapters/transcription/README.md)。模型的 `transcription_route` 合同归 `@app/schemas/transcription`。
- 端口不接受语言、提示词或返回格式参数。语言由服务识别，服务返回时用来选择长音频的去重规则，没有返回时使用中文规则。
- 句子级时间不是必有的：只返回文字时，短音频是一个从 0 开始的段落，长音频按片段给出时间。

## 用量

`TranscriptionPort` 由宿主创建并注入，用量规则由宿主拥有，本 feature 不依赖宿主的实现。短音频和长音频服务都要求传入端口，路由要求传入两个服务。

- 请求必须带用途：短音频是 `audio_transcription`，长音频是 `long_audio_transcription`。长音频的每段是一次请求，各记一次。
- 宿主完成选模和凭据检查后才发出请求，因此请求发出前的失败不计入。
- 请求失败时端口抛出 `TranscriptionFailure`，只带分类、稳定错误码和是否可重试。
- 请求可带 `signal`，中止会取消实际请求并记为取消。目前只有设置里的“测试调用”会传；短音频和长音频服务不提供取消，账上只有成功和失败。写账失败会结束整次转写，不再请求后面的片段。

宿主实现是 [`createMeteredTranscriptionPort`](../../app-hosts/linnya/adapters/transcription/orchestration/createMeteredTranscriptionPort.ts)，记账规则见 [AI 调用规范](../../../docs/development/ai-calls.md#5-用量与诊断)。

## 长音频流程

1. 音频处理 worker 流式解码并切为带重叠的片段。
2. `LongAudioTranscriptionService` 逐片调用 `TranscriptionPort`，不直接请求供应商。
3. 有句子/单词时间戳时按时间合并；没有时间戳时使用文本对齐并输出低置信度片段级时间。
4. 格式化为前端需要的完整文本、段落、模型和处理统计。
5. 服务在工作区临时目录（或调用方指定的 `tempDir` 父目录）下为每次请求创建独立子目录。Worker 在其中写入 WAV 分片，上传的录音副本也放在请求目录内。
6. 成功、解码失败或模型调用失败后，服务都只清理自己创建的请求目录。显式设置 `keepTempFiles` 时保留调试分片并删除上传副本。按路径传入的原录音由调用方管理。

进度阶段由长音频编排拥有，当前依次为 preprocessing、transcribing、merging、formatting、done。Renderer 只展示事件，不能复制进度权重或合并规则。

## 开发规范

- 上层新增转写消费方时，注入 `TranscriptionPort`；禁止注入具体供应商或宽 AI 能力。
- 新增供应商或接口在宿主适配器完成，优先使用官方 AI SDK package，本模块不需要修改。
- 业务规则放在 `functions/`，多步骤和副作用放在 `orchestration/`，类型与错误放在 `definitions/`。
- 端口不决定重试、切模型或业务降级。调用次数与失败策略由业务编排显式拥有。
- 日志只能包含阶段、模型 ID、字节数、时长、片段数、字符数、错误的类型和稳定错误码；不得输出文件名、路径、转写文字、错误原文、音频 base64、API key 或完整供应商错误 body。

## 测试门禁

每次修改至少运行对应的业务测试：

- 宿主适配器的请求、结果投影和失败归类；
- `TranscriptionService` 经窄 port 的参数与结果流转；
- 重叠切分、长音频合并和格式化；
- Backend/Main build 与生产 import 审计。

受控 HTTP E2E 应验证实际 URL、请求格式、认证、单次调用和结果投影，但不得依赖真实账户密钥。正式安装包验证属于桌面发行门禁，不阻断纯 TypeScript ASR 边界迁移。

## 已知限制

- 文本幻觉去重已禁止把英文词内双写字母和中文正常叠字当作单字符模式；原有 5 个文本损坏回归已修复，完整 Transcription 测试集为 42 项通过。后续调整模式边界时必须同时覆盖中英文正常文本和多字符幻觉。
