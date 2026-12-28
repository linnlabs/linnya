# Linnya Application Layer

`application/` 保存 Linnya App Host 的应用用例：当一个能力需要协调多个 domain、runtime owner 或持久化边界时，由这里通过窄 public contract 与 port 组织执行顺序。具体业务规则仍归属对应 domain 或 feature，外部协议、数据库和 Electron 细节仍归属 adapter。

每个一级目录是一项独立能力。目录内部继续按职责使用 `definitions/`、`functions/`、`orchestration/`、`registry/` 和 feature-local `shared/`；`orchestration/` 只负责步骤和分支，不承载计算规则。

## 命名边界

- 对外可调用的一项应用能力命名为 `*UseCase`，组合多个用例的宿主生命周期对象可命名为 `*ApplicationScope`、`*Runtime` 或 `*Lifecycle`。
- `Workflow` / `workflow` 保留给未来可注册、可配置、可执行的工作流产品，不能再用于普通应用层函数、接口、变量或目录。
- `orchestration/` 是代码职责名称，不是产品概念，可以继续用于放置多步骤应用编排。

新增能力前应先确认单一 domain 能否拥有它。只有真正跨边界的应用用例才进入本目录，禁止把这里演变成通用业务逻辑或 adapter 杂物间。

## 跨 owner 生命周期

- [one-shot-generation](./one-shot-generation/README.md) 将用途定义、流式文字推理与用量累计串联起来，统一提供一次性文字生成、重试和取消。
- [model-onboarding](./model-onboarding/README.md) 统一正式 Provider、自定义 API 与本地 Ollama 的端点绑定和对话模型投影，并协调正式连接的模型注册与归属恢复。
- `conversation-runtime/`：在 Conversation routes 开放前，按固定顺序提交 Commands 与 Profiled Code Sandbox 两个生产 owner；它不依赖 Electron 或具体进程载体。

- `research/`：主研究 Agent 的单次委派与交付用例，跨文档、引用和统一 child run 完成交接；旧固定调度仅服务已接纳运行恢复；不承载通用工作流产品或第二套运行状态机。
- `document-properties/`：`read_file` 正文前的只读属性段，合成语义层的标签与字段值和文档引用的被引用数；文件工具写入时识别原样带回的属性段，拒绝改动它。
- `conversation-attention/`：任意对话停下来等用户批准命令、等回答提问，或停下后仍有归用户处理的待答决策卡时，在用户未查看该对话的前提下叫用户一声；区分本人、外部入口、被派、定时四种来源，重启先采基线不重播旧等待，见相邻 README。
- [comment-agent-runs](./comment-agent-runs/README.md)：把评论交给 Agent，运行结束后写回回复；合成评论、对话运行与运行事实，评论领域不认识 Agent。
- `document-backlinks/`：“被引用”弹窗按每一处列出（正式、待接受、可能提及）与“设为引用”；合成引用索引、Workspace 身份与 Markdown 正文，Host 内部通道，不进插件门面。
- `markdown-block-extraction/`：块菜单“抽成新笔记”的预览与一次事务完成的抽出，合成 Markdown 拆分规则、Workspace 建文档与引用索引；Host 内部通道，不进插件门面。
- `document-version-authors/`：文档历史每一版是谁改的；按版本身份读操作记录（操作明细优先），带上运行所在对话的标题，供 `document-history:list` 合成。
- `project-overview/`：项目概览的一张表，合成 VFS 文档与位置、操作记录的新建者和最近修改、对话标题与 Markdown 待审阅数。
- `storage-space/`：设置页的受管存储聚合盘点与精准清理委托；不枚举逐对话详情，见相邻 README。
- `run-document-changes/`：按会话所属项目读操作记录，列出一轮回复的根运行（含子运行）改过的文档，并带上各文档 owner 的当前状态（Markdown 待审阅数）；不执行接受、撤回或恢复。
- `run-input-provenance/`：协调原运行 descriptor 与正式输入事件，匹配当前 root 的有界原句；只提供输入出处，不认证事实、作者解释或执行授权。
