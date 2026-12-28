# Custom Agents Runtime Definitions

本目录把用户保存在 `custom-agents` 里的 Agent 定义转换为运行时 `AgentDefinition`，并作为 `agent-registry` 的用户 Agent 来源登记。

## 边界

- `agent-registry` 不读数据库。它只消费本目录登记的窄端口 `UserAgentDefinitionSource`（`findCurrentById`、`findByPromptKey`、`listCurrent`、`listCallableAgents`）；未登记时等同于没有用户 Agent。
- 这里只读定义并转换，不拥有保存、版本、软删除或清理规则；那些归 [Custom Agents domain](../../../../domains/custom-agents/README.md)。
- 不处理接口、命令、界面和定时任务；被当前 Agent 找来帮忙时的候选名单、路由键与转换规则归这里，工具执行链归 `subagent`。

## 身份与版本路由

- `AgentDefinition.id` 是 `custom:<agentId>`。会话选中的 `selected_agent_id`、运行记录里的 `callerAgentId` / `agent_spec_id`、被找来帮忙时的身份都保存这个稳定身份。
- `AgentDefinition.promptKey` 是 `custom:<agentId>@<version>`（对话用途）、`custom:<agentId>@<version>/helper`（帮忙用途）或 `custom:<agentId>@<version>/scheduled`（定时运行的无人值守用途），带版本号和用途。运行描述冻结的 `request.promptKey` 固定在开始时那一版：恢复时 `requireRuntimeCompatibility` 按这个键取到同一版定义，用户中途改名、改设置或删除都不会让停着的运行续不了；`agentTaskResolver` 的缓存也按 key 区分版本与用途。新的一轮仍从 `selected_agent_id` 取当前对话版本；定时运行由请求里的 `scheduled_run` 选择无人值守用途，对话里保存的仍是 `custom:<agentId>`。
- 拼接与解析只在 [`userAgentIdentity.ts`](../../agent-registry/userAgentIdentity.ts) 一处实现，解析结果带 `role`。
- 按 `id` 只返回未删除的当前版本；按 `promptKey` 取版本时，即使 Agent 已删除也返回该版，用于停着的运行续完。已删除定义带 `newRunUnavailableReason`（“这个 Agent 已删除”），新运行会被 `assertAgentNewRunAvailable` 拦下；已清理或不存在返回 `undefined`。
- `listCallableAgents` 返回可按名称找来帮忙的当前未删除 Agent：有项目时取本项目加不限项目的，没有项目时只取不限项目的；只包含 `invocable` 为真且排除当前 Agent 自己的项，按名称稳定排序；`promptKey` 是带当前版本的 helper 键。
- `resolveMentionedAgents` 按运行时身份取用户点名的 Agent 的当前版本，不看项目和 `invocable`；已删除、找不到的和当前 Agent 自己不返回。

## 转换规则

[`toCustomAgentDefinition.ts`](./functions/toCustomAgentDefinition.ts) 是纯函数，输入带 `role: 'conversation' | 'helper'`，共用名称、说明、提示段、技能、权限上限和固定模型规则：

- 对话用途以当前生效的默认 Agent 定义（从 resolver 取，含插件加给默认 Agent 的工具）为底；帮忙用途以通用子 Agent（`SUBAGENT_GENERAL`）定义为底，因此工具、步数、收尾策略、上下文策略都沿用通用子 Agent，本来就没有 `subagent`、`ask`、`task_write`、`skill_manage`，`canDelegate` 在 helper 上不起作用。帮忙用途在通用子 Agent 工具集上额外加入 `generate_image`，通用子 Agent 与插件的子 Agent 不加；子运行沿用父运行的图片生成模型绑定，生成的图片以 `conversation:/...` locator 进入 subagent 结果的正式 `artifacts`，父 Agent 用 `read_file(locator=...)` 查看，并按 observation 的说明在回复里用图片 Markdown 展示给用户。
- `displayName` 取名称，`description` 取说明；`id` 始终是 `custom:<agentId>`，`promptKey` 按用途取对话键、helper 键或 scheduled 键。定时用途先按对话用途转换，再套 `deriveUnattendedAgent` 的无人值守改造，保留用户提示词、权限上限和工具规则，同时去掉 `ask`、`skill_manage` 并要求定时入口。
- `model` 为 `fixed` 时写入 `modelPolicy: { kind: 'fixed', modelId: modelConfigId }`；`modelConfigId` 就是模型目录的 `ModelConfig.id`（与定时任务的 `model_config_id` 是同一个取值）。`inherit` 不写策略，沿用各自底子的模型策略（对话是默认 Agent，helper 是 `inherit_parent`）。调用方显式传 `options.model_id` 仍优先于固定模型；来自 Agent 定义的固定模型在当前模型目录里查不到（已删除或停用）时，新根运行在写用户消息和发出接纳回执之前拒绝，错误说明哪个 Agent 的哪个模型不可用，不回落默认模型；helper 调用遇到同样情况作为本次工具调用失败交回父 Agent，父运行继续。上下文用量估算只用调用方传入的模型，不自己推断。
- `permissionCap` 为 `standard` / `read_only` 时写入 `commandPermissionCap`，`inherit` 不写；内置与插件 Agent 不写这个字段。根运行首次确定档位时取对话档位与上限中较低者，持久 child 取父级与自身上限中较低者，随运行描述一起冻结，恢复不重算；`snapshot.source` 仍表示基础档位来自全局设置还是对话设置，不为上限增加新值。
- `availableTools` 去掉 `skill_manage`；对话用途 `canDelegate` 为 `false` 时写 `subagentOnlyWhenMentioned: true`，每次运行按有没有点名收窄，helper 永远去掉 `subagent`；技能模式为 `none` 时去掉 `skill`。
- 技能模式 `none` 不启用，`all` 启用，`selected` 启用并写入 `skill.allowedSkills` 允许名单。
- 系统提示在底子 `systemPromptBuilder(request)` 结果后追加 `<custom_agent>` 段，声明这是用户设置的自定义 Agent，并放入用户系统提示词。

## 被当前 Agent 找来帮忙

`freezeAgentRunInput` 在工具表含 `subagent` 时填请求里的冻结名单 `callableAgents`（每项含 `agentId`、名称、说明与带版本的 helper `promptKey`）：没有限定委派范围的 Agent 取 `listCallableAgents`，用户点名的一律经 `resolveMentionedAgents` 加入。原因：工具说明在整个运行里保持不变，父运行停下再继续时，子调用核对的 `promptKey` 仍是同一版，用户中途改名、改设置或删除都不会让它对不上。名单随运行描述冻结，经 `deriveLinnyaToolSchemaContext` 给工具说明、经 `toolContextFactory` 进入 `ToolContext` 供执行时查名单；子运行按自身定义或自己的冻结请求计算，不继承父级名单。

用户点名（`user_input.metadata.mentioned_agents`，最多 3 个）表示“这件事要找它”：不受项目、`invocable` 和当前 Agent 的 `canDelegate` 限制，权限仍不高于当前对话。被点名的 Agent 除了当前 Agent 写的交接，还会收到这条消息的原文和引用内容，不全靠转述；点名、原文和引用随请求冻结，停下再继续不变。父工具卡和 `delegation` 里只有当前 Agent 写的交接。

## 技能允许名单

`config.skill.allowedSkills` 未写表示不限；写入后同时约束三处：系统提示的技能目录、`skill` 工具的 `activate` / `read_resource` / `list_resources` 动作、恢复兼容性摘要。运行请求首次接纳时由 `freezeAgentRunInput` 把名单写进请求并随描述冻结，经 `toolContextFactory` 进入 `ToolContext`；子运行按自己的定义或冻结请求计算，不继承父级。名单外的技能变化不影响已暂停运行恢复；名单内的技能变化继续按现有恢复规则拒绝。名单里未安装的技能不报错，只是不出现在目录中。

## 装配

[`createUserAgentDefinitionSource.ts`](./orchestration/createUserAgentDefinitionSource.ts) 通过 [`createRuntimeCustomAgents.ts`](./orchestration/createRuntimeCustomAgents.ts) 创建 `createSqliteCustomAgents` 服务并读取数据，服务在首次查询时惰性准备语句。应用后端启动时在 `bootstrapAgentRuntimeSingletons` 中先登记来源，再执行启动恢复和创建后续 Flow / 定时任务；恢复与任务解析都可能按 `promptKey` 查定义，因此登记必须早于它们。启动清理处复用同一服务工厂调用 `purgeExpired(now)`，失败只记警告。

## 验证

```bash
pnpm -s exec vitest run src/domains/custom-agents src/app-hosts/linnya/agent-registry src/app-hosts/linnya/application/custom-agents src/app-hosts/linnya/application/run-resumption src/app-hosts/linnya/adapters/flow src/app-hosts/linnya/adapters/child-runs src/features/skills src/tools/skill
```
