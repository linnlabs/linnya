# 开发规范总目录

改代码前先在这里按“要做什么”找到已有机制和它的规范。每行只写机制名、一句话用途和 owner 文档；规则本身以 owner 文档为准，这里不复制。

用法：

1. 找到最接近的一行，先读右边的 owner 文档，再读相邻 README 和调用链。
2. 用“已有机制”一列的名字在代码里搜。只搜事件名或字段名容易漏掉已有机制，例如只搜 `tool_process` 找不到工具参数流式占位，要搜 `emitPlaceholder`。
3. 都对不上，再按[代码质量](./code-quality.md)第 2～4 节判断该复用什么、新代码放哪里。

Conversation 和插件各有更细的二级导航：[Conversation Platform 按问题查文档](../conversation-platform/README.md#3-按问题查文档)、[插件章节导航](../plugins/README.md#章节导航开发啥看啥)。本页只把人指到那里，不展开它们的内容。

## 1. 所有改动

| 要做什么 | 已有机制 | 先读 |
| --- | --- | --- |
| 判断改动归哪个模块、依赖能往哪个方向走 | owner 地图；`domains`/`features`/`definitions`/`functions`/`orchestration` 分层 | [工程地图](../../AGENTS.md)、[后端代码归属规则](../../src/README.md#6-代码归属规则) |
| 新写函数或流程前查有没有现成的 | `@linnya/foundation`、`@app/schemas` 显示规则、共享位置清单 | [代码质量：不重复实现](./code-quality.md) |
| 理解产品概念：项目、文档、对话、插件 | 产品模型 | [产品模型总览](../product-model-overview.md) |
| 写 README 或文档、决定放哪里 | owner README、模块 `docs/`、根 `docs/` | [文档编写规范](./documentation.md)、[文档治理](../documentation-governance.md) |
| 判断表格单元格里的块能否由 Markdown 完整表达 | `@linnya/markdown-document-core`：`PORTABLE_MARKDOWN_TABLE_CELL_BLOCK_TYPES`、`isPortableMarkdownTableCellBlock` | [Markdown Document Core](../../packages/markdown-document-core/README.md#正式正文与可逆投影) |
| 限制嵌入 Markdown 编辑器在表格单元格里生成不可移植块 | `guardMarkdownTableCellExtensions`、`createMarkdownTableCellClipboardExtension` | [独立 Markdown 编辑表面](../../apps/renderer/domains/editor/features/embedded-markdown/README.md#表格单元格块编辑限制) |
| 选测试、提交前检查 | `ci:quick`、`ci:local`、定向 Vitest | [构建与测试](./build-and-test.md) |
| 找已有的业务验收场景 | 场景索引 | [业务验收入口](./acceptance-scenarios.md) |
| 重跑前端套件、按插件筛选或复核截图 | `pnpm -s test:frontend:e2e` | [前端端到端验收清单](../../scripts/e2e/README.md) |

## 2. Agent 工具

| 要做什么 | 已有机制 | 先读 |
| --- | --- | --- |
| 新增或修改一个 Agent 工具 | `BaseTool`、`StructuredToolResult`、错误处理规范、幂等执行规范 | [工具开发规范](../../src/tools/README.md) 第 1～3 节 |
| 模型还在流式写参数时就显示工具卡 | `streaming` policy 的 `emitPlaceholder`：占位 `tool_process` 带 `meta.ephemeral`，只给实时界面，不落历史 | [工具占位渲染](../../src/tools/README.md#c-工具占位渲染早期-tool_call) |
| 历史压缩时把工具结果缩成一句 | `getExecutionSummary`，由 `ToolHistoryCompressor` 使用 | [工具开发规范 4.d](../../src/tools/README.md#d-getexecutionsummary) |
| 给工具做卡片和紧凑步骤 | `ToolUiConfig`、`compactStep`、alias 解析、admission projector | [工具卡 UI 注册](../conversation-platform/09-tools.md#8-工具卡-ui-注册)、[Renderer 展示开发入口](../../src/tools/README.md#a-renderer-展示开发入口) |
| 工具卡要读 subrun trace 或对话资源 | `ToolUiConfig.runtime` 逐项声明 capability | [Renderer 展示开发入口](../../src/tools/README.md#a-renderer-展示开发入口) |
| 工具输出太长，要分段续读 | ToolOutputStore、`tool_output_read` | [ToolOutputStore](../../src/tools/tool_output/README.md) |
| 宿主在模型之外直接发起工具 | `tool_call_decision` 在执行前带完整 `args` | [Host 确定性发起工具](../conversation-platform/09-tools.md#10-host-确定性发起工具) |
| 插件贡献工具 | 工具名单单一真源、`derivePluginAwareToolContext` | [插件工具与 ToolContext](../plugins/guides/07-tools.md) |

## 3. 命令、Shell 与 CLI

| 要做什么 | 已有机制 | 先读 |
| --- | --- | --- |
| Agent 运行宿主命令：权限、审批、进程、输出 | Commands domain | [Commands](../../src/domains/commands/README.md) |
| 改 `shell` / `process` 工具的模型可见合同 | Shell tool、Process tool | [Shell](../../src/tools/commands/shell/README.md)、[Process](../../src/tools/commands/process/README.md) |
| Agent 通过 Shell 调插件命令 | Plugin CLI bridge、`linnya <插件> …`、`entry.command` | [Plugin CLI bridge](../../src/app-hosts/linnya/application/plugin-cli-shell-bridge/README.md)、[插件 CLI 接入](../plugins/guides/21-plugin-cli.md) |
| 从命令行发消息、观察运行、处理等待用户 | `linnya` CLI | [Linnya CLI](../../apps/linnya-cli/README.md) |
| 给 `linnya` 新增命令，或把 Shell 内建命令开放给外部终端 | `@app/schemas/linnya-commands`、`linnya-command-usage`、`createCoreCli` | [Agent Shell 内建 CLI](../../src/app-hosts/linnya/application/core-cli/README.md)、[外部终端运行 linnya 命令](../../src/app-hosts/linnya/application/linnya-command/README.md) |
| 让 Agent 提交带预览和推荐的方案，等人选择 | 决策卡、`linnya decisions`、`ConversationDecisions` | [决策卡](../../src/app-hosts/linnya/application/conversation-decisions/README.md) |
| 跨文档类型查询、比较与恢复保留版本 | `linnya history` / `linnya diff` / `linnya restore`、`DocumentVersionDiffCapability`、`DocumentHistoryCapability`、`@linnya/text-diff-core` | [外部 CLI 合同](../../apps/linnya-cli/README.md#查询比较和恢复文档版本)、 [文档历史](../../src/domains/document-history/README.md)、[Text Diff Core](../../packages/text-diff-core/README.md) |
| 查看、回复、新增和删除文档评论 | `linnya comments`、`createDocumentCommentOperations`、`DocumentCommentsCapability` | [评论](../../src/domains/comments/README.md)、[Core CLI 评论](../../src/app-hosts/linnya/application/core-cli/README.md#评论) |

## 4. Conversation：事件、持久化与展示

| 要做什么 | 已有机制 | 先读 |
| --- | --- | --- |
| 新增 RuntimeEvent，或改事件、落盘、实时投影 | `RoutedRuntimeEvent`、EventStore、`conversation_ui_messages`、SSE | [Conversation Platform](../conversation-platform/README.md)、[后端事实与存储](../../src/README.md#3-事实存储与-ui-read-model) |
| 分清各种 ID | `answer_id`、`tool_call_id`、`message_id`、`visual_turn_id` | [身份](../conversation-platform/01-identity.md) |
| 判断字段放哪个 schema | `@app/schemas` 严格解析 | [Schema 合同](../conversation-platform/04-schema-contract.md)、[Schemas](../../packages/schemas/README.md) |
| 改滚动、吸底、估高、虚拟列表 | TanStack 虚拟列表适配、滚动控制器 | [Conversation 虚拟化](../../apps/renderer/domains/conversation/docs/conversation-virtualization.md)、[渲染](../conversation-platform/07-render.md) |
| 改运行状态行、用时 | 执行状态展示 | [运行状态行](../../apps/renderer/domains/conversation/shared/execution-presentation/README.md) |
| 输入框加引用、@ 候选、附件位 | 输入贡献三原语、`user_quote` | [输入贡献](../../apps/renderer/domains/conversation/docs/input-contribution.md)、[插件对话输入](../plugins/guides/19-conversation-input.md) |
| 回答里的引用 | Citation producer | [Citation](../../src/domains/citation/README.md) |
| 自动重试、继续、重新发送 | 重试与续跑规则 | [重试与续跑](../conversation-platform/13-retry-and-resumption.md) |
| 对话停下等用户（批准、回答、决策卡）时发系统通知或应用内提示 | `conversation-attention`、`connectConversationAttention`、`createConversationAttentionSettings`、`createConversationAttentionVisibilityTracker` | [Conversation attention](../../src/app-hosts/linnya/application/conversation-attention/README.md) |
| 设置 Agent 写入 Markdown 的确认方式 | `createMarkdownRevisionSettings`、`markdown-revision-settings`、`writeMarkdownDocumentFromText` | [对话设置](../../apps/renderer/domains/settings/README.md#对话页的改动修订)、[正文与修订提交](../../src/domains/markdown/README.md#pending-与-editor-提交) |
| 改完要跑哪些对话门禁 | 测试分层、合同 guard、真机门禁 | [测试与门禁](../conversation-platform/11-testing-gates.md) |

## 5. Renderer 界面

| 要做什么 | 已有机制 | 先读 |
| --- | --- | --- |
| 新增通用组件、浮层、定位、焦点、快捷键 | `@linnya/renderer-ui` 准入规范 | [Renderer UI](../../packages/renderer-ui/README.md) |
| 颜色、字体、间距、圆角、动效 | 设计 token | [设计规范](../../packages/renderer-ui/docs/design.md) |
| 延迟、防抖、轮询、按帧合并 | renderer-ui 调度函数；ESLint 禁止直接调 `setTimeout`、`requestAnimationFrame` | [界面时序](../../packages/renderer-ui/README.md#界面时序) |
| 显示时间、数字、大小，排序比较 | Renderer 本地化；业务模块不直接调 `Intl` | [本地化](../../apps/renderer/app/localization/README.md) |
| 颜色运算：对比度、色相、色域 | `@linnya/color-core` | [Color core](../../packages/color-core/README.md) |
| 设置页的布局、添加按钮、反馈与列表 | Settings Kit | [Settings Kit](../../apps/renderer/domains/settings/docs/settings-kit.md) |
| 新增顶层场景或前端 domain；store、functions、orchestration 怎么分 | 场景导航、domain 目录约定、状态方向门禁 | [Renderer domains](../../apps/renderer/domains/README.md)、[代码质量第 6 节](./code-quality.md#6-全仓审计的方法与边界) |
| 当前项目与界面导航 | `app/navigation` | [导航](../../apps/renderer/app/navigation/README.md) |
| 请求用户一次确认多件待办 | `linnya needs`、`createWorkbenchBatches`、`workbench-changed` | [一并确认](../../src/app-hosts/linnya/application/workbench/README.md#一并确认)、[HTTP](../../src/features/workbench/README.md) |
| 跨项目看进展、运行和待用户处理的事，或给总览加一类来源 | 跨项目总览、`readWorkbenchSummary`、`workbench-changed` | [Workbench 读取层](../../src/app-hosts/linnya/application/workbench/README.md)、[界面](../../apps/renderer/domains/workbench/README.md) |
| 在真实 Desktop 里验界面 | Desktop 探针 `pnpm -s probe` | [Desktop 探针](../../scripts/development/features/desktop-probe/README.md) |
| 判断渲染端操作系统（macOS / Windows、文件管理器名称） | `@/shared/utils/platform`：`isMacPlatform`、`isWindowsPlatform`、`resolveFileManagerPlatform` | [Renderer Shared Utils](../../apps/renderer/shared/utils/README.md#操作系统平台判断sharedutilsplatform) |
| 记录 Renderer 性能采样、标记或声明预算 | `window.__LINNYA_PERF__`、`formatPerfMarkName`、`HOST_PERF_BUDGETS`、`@plugin/renderer/perfObservability` | [Renderer 统一性能观测层](../../apps/renderer/shared/observability/README.md) |
| 把别处更新的正文落到已打开的文档，保留撤销历史、光标和进行中的写作 | Editor 域 `functions/alignEditorDocument.ts`；事务标记 `markRemoteDocumentTransaction` | [Editor AI 写作](../../apps/renderer/domains/editor/README.md#ai-写作)、[Markdown 文档会话](../../apps/renderer/domains/editor/features/document-session/README.md#正文在别处更新时) |

## 6. 数据与存储

| 要做什么 | 已有机制 | 先读 |
| --- | --- | --- |
| 项目文档树与 `workspace:/` 路径 | Workspace VFS | [Workspace VFS](../../src/features/workspace/vfs/README.md) |
| 给文档、文件夹取名，或做让用户填名称的界面 | `normalizeWorkspaceNodeName`：路径分隔符换成“-”，“.”和“..”等于没有名称 | [节点名称](../../src/features/workspace/README.md#节点名称) |
| 写入成功后让界面刷新 | Workspace Mutation Bus | [Workspace Mutation Bus](../workspace-mutation-bus.md) |
| 让一种文档支持评论，或读写评论 | `DocumentCommentsCapability`、`createDocumentCommentOperations`、`workspace.comments.updated` | [评论](../../src/domains/comments/README.md) |
| 合并编辑器和别处对同一条评论的改动 | `rebaseAnnotatedDocument`、`mergeAnnotation` | [两边都改了](../../apps/renderer/domains/editor/features/Annotation/README.md#两边都改了) |
| 把评论交给 Agent、读处理状态 | `createCommentAgentRuns`、`document-comments:agent-runs:*` | [把评论交给 Agent](../../src/app-hosts/linnya/application/comment-agent-runs/README.md) |
| 后端跟着运行变化做事、判断一次运行到了哪一步 | `createCoalescedCheck`、`classifyRunExecution` | [运行事实](../../src/app-hosts/linnya/application/conversation-activity/README.md) |
| 新建、删除项目 | 项目生命周期 | [Projects](../../src/domains/projects/README.md) |
| 存资产字节、对话过程文件 | Assets、conversation-files | [Assets](../../src/domains/assets/README.md)、[Conversation files](../../src/domains/conversation-files/README.md) |
| 连接数据库、写迁移 | `DatabaseService`；插件表走插件迁移 | [工程地图 4.2](../../AGENTS.md#42-数据与存储边界)、[插件数据库与迁移](../plugins/guides/06-database.md) |
| 前后端传数据 | `@app/schemas`，进入可信代码前 schema parse | [Schemas](../../packages/schemas/README.md) |

## 7. Agent 与模型

| 要做什么 | 已有机制 | 先读 |
| --- | --- | --- |
| 需要调用 AI | 先区分 Agent 运行、一次性调用、后台任务的文字请求与专用模型能力 | [AI 调用规范](./ai-calls.md) |
| 保存用户自定义 Agent：定义、版本、软删除与清理 | Custom Agents domain | [Custom Agents](../../src/domains/custom-agents/README.md) |
| 把用户自定义 Agent 接入运行时：身份、带版本路由键、技能名单 | 用户 Agent 定义来源 | [Custom Agents runtime definitions](../../src/app-hosts/linnya/application/custom-agents/README.md) |
| 新增或修改 Agent：prompt、工具白名单、step policy | Agent Registry | [Agent Registry](../../src/app-hosts/linnya/agent-registry/README.md) |
| 模型目录、端点、凭据引用 | Model Catalog、`CredentialReference` | [Model Catalog](../../src/domains/model-catalog/README.md) |
| Provider 请求、流、usage | Model Inference、inference adapter | [Model Inference](../../src/domains/model-inference/README.md)、[Inference adapter](../../src/app-hosts/linnya/adapters/inference/README.md) |
| 把通用运行能力接进 Linnya | App Host 装配；产品语义不进 Linnkit | [App Host](../../src/app-hosts/linnya/README.md) |

## 8. 插件

| 要做什么 | 已有机制 | 先读 |
| --- | --- | --- |
| 开发插件的任何一部分 | 章节导航、十三条铁律 | [插件开发](../plugins/README.md) |
| 插件需要宿主的新能力 | 窄门面 | [宿主平台门面](../plugins/guides/11-host-facades.md) |
| 让插件的任务出现在跨项目总览 | `projectWorkItems` 贡献 | [项目工作项](../../packages/plugin-host-contract/README.md#项目工作项) |
| 改宿主开放给插件的合同 | Plugin host contract | [Plugin host contract](../../packages/plugin-host-contract/README.md) |

## 9. 构建、测试与门禁

| 要做什么 | 已有机制 | 先读 |
| --- | --- | --- |
| 开发构建与启动顺序 | 开发构建依赖图；`dev:electron --build-only` | [开发构建会话](../../scripts/development/features/build-session/README.md) |
| 同时运行多个 Desktop | 各工作目录独立的 profile、端口与 CLI 连接 | [多工作目录并行开发](./env-local.md#多工作目录并行开发) |
| 原生模块 ABI | Electron/Node 双 ABI | [原生模块](./native-modules.md) |
| 写业务验收、自动存证据 | 验收证据、探针动作 | [验收证据](../../scripts/test-runner/features/acceptance-evidence/README.md) |
| 本地跑和 GitHub 一样的 CI | `ci:local`、步骤调度声明 | [本地 CI](../../scripts/development/features/local-ci/README.md)、[插件增量 CI](../../scripts/development/features/plugin-ci/README.md) |
| 防止已统一的写法回潮 | `guard:shared-implementations` 等只减不增的基线 | [代码质量第 5 节](./code-quality.md#5-门禁)；全部门禁见根 `package.json` 的 `guard:*` |
| 防止绕过统一入口调用 AI、界面直接请求生成接口或业务代码直接请求供应商 | `guard:model-inference-boundary`（INFERENCE-04/28/29/30）与只减不增存量名单 | [AI 调用规范第 6 节](./ai-calls.md#6-门禁) |
| 新增 Renderer 可见包入口或检查 Vite/Vitest/TS 别名与类型基线 | `rendererModuleResolutionCatalog`、`generate:renderer-module-resolution`、`guard:renderer-module-resolution`、`typecheck:renderer`、`guard:tsc-baseline` | [Renderer domains 工程配置](../../apps/renderer/domains/README.md#工程配置速记vite--tsconfig常见疑问)、[构建与测试](./build-and-test.md#3-按改动范围验证) |
| 让插件包内测试进入类型检查 | 独立 `tsconfig.tests.json`，由包的 `typecheck` 一并执行 | [测试、验收与守卫](../plugins/guides/16-testing-and-guards.md#新插件最小验收) |

## 维护

新增一项开发机制或规范时，详细规则写在它的 owner 文档里，并在本页对应主题加一行：机制名要能直接搜到，用途只写一句。owner 文档移动或改标题时同步改这里，死链由 `pnpm run guard:markdown-links` 拦。
