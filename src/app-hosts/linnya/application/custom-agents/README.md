# Custom Agents Runtime Definitions

本目录把用户保存在 `custom-agents` 里的 Agent 定义转换为运行时 `AgentDefinition`，并作为 `agent-registry` 的用户 Agent 来源登记。

## 边界

- `agent-registry` 不读数据库。它只消费本目录登记的窄端口 `UserAgentDefinitionSource`（`findCurrentById`、`findByPromptKey`、`listCurrent`）；未登记时等同于没有用户 Agent。
- 这里只读定义并转换，不拥有保存、版本、软删除或清理规则；那些归 [Custom Agents domain](../../../../domains/custom-agents/README.md)。
- 不处理接口、命令、界面、被别的 Agent 调用和定时任务。

## 身份与版本路由

- `AgentDefinition.id` 是 `custom:<agentId>`。会话选中的 `selected_agent_id`、运行记录里的 `callerAgentId` / `agent_spec_id` 都保存这个稳定身份。
- `AgentDefinition.promptKey` 是 `custom:<agentId>@<version>`，带版本号。运行描述冻结的 `request.promptKey` 固定在开始时那一版：恢复时 `requireRuntimeCompatibility` 按这个键取到同一版定义，用户中途改设置不会让停着的运行续不了；`agentTaskResolver` 的缓存也按 key 区分，新旧版本不会串。新的一轮仍从 `selected_agent_id` 取当前版本。
- 拼接与解析只在 [`userAgentIdentity.ts`](../../agent-registry/userAgentIdentity.ts) 一处实现。
- 按 `id` 只返回未删除的当前版本；按 `promptKey` 取版本时，即使 Agent 已删除也返回该版，用于停着的运行续完。已删除定义带 `newRunUnavailableReason`（“这个 Agent 已删除”），新运行会被 `assertAgentNewRunAvailable` 拦下；已清理或不存在返回 `undefined`。

## 转换规则

[`toCustomAgentDefinition.ts`](./functions/toCustomAgentDefinition.ts) 是纯函数，以当前生效的默认 Agent 定义（从 resolver 取，含插件加给默认 Agent 的工具）为底：

- `displayName` 取名称，`description` 取说明，其余配置与默认 Agent 相同。
- `model` 为 `fixed` 时写入 `modelPolicy: { kind: 'fixed', modelId: modelConfigId }`；`modelConfigId` 就是模型目录的 `ModelConfig.id`（与定时任务的 `model_config_id` 是同一个取值）。`inherit` 不写策略，沿用默认 Agent 的模型选择。调用方显式传 `options.model_id` 仍优先于固定模型；来自 Agent 定义的固定模型在当前模型目录里查不到（已删除或停用）时，新根运行在写用户消息和发出接纳回执之前拒绝，错误说明哪个 Agent 的哪个模型不可用，不回落默认模型。上下文用量估算只用调用方传入的模型，不自己推断。
- `permissionCap` 为 `standard` / `read_only` 时写入 `commandPermissionCap`，`inherit` 不写；内置与插件 Agent 不写这个字段。根运行首次确定档位时取对话档位与上限中较低者，持久 child 取父级与自身上限中较低者，随运行描述一起冻结，恢复不重算；`snapshot.source` 仍表示基础档位来自全局设置还是对话设置，不为上限增加新值。
- `availableTools` 去掉 `skill_manage`；`canDelegate` 为 `false` 时再去掉 `subagent`；技能模式为 `none` 时去掉 `skill`。
- 技能模式 `none` 不启用，`all` 启用，`selected` 启用并写入 `skill.allowedSkills` 允许名单。
- 系统提示在默认 `systemPromptBuilder(request)` 结果后追加 `<custom_agent>` 段，声明这是用户设置的自定义 Agent，并放入用户系统提示词。

## 技能允许名单

`config.skill.allowedSkills` 未写表示不限；写入后同时约束三处：系统提示的技能目录、`skill` 工具的 `activate` / `read_resource` / `list_resources` 动作、恢复兼容性摘要。运行请求首次接纳时由 `freezeAgentRunInput` 把名单写进请求并随描述冻结，经 `toolContextFactory` 进入 `ToolContext`；子运行按自己的定义或冻结请求计算，不继承父级。名单外的技能变化不影响已暂停运行恢复；名单内的技能变化继续按现有恢复规则拒绝。名单里未安装的技能不报错，只是不出现在目录中。

## 装配

[`createUserAgentDefinitionSource.ts`](./orchestration/createUserAgentDefinitionSource.ts) 通过 [`createRuntimeCustomAgents.ts`](./orchestration/createRuntimeCustomAgents.ts) 创建 `createSqliteCustomAgents` 服务并读取数据，服务在首次查询时惰性准备语句。应用后端启动时在 `bootstrapAgentRuntimeSingletons` 中先登记来源，再执行启动恢复和创建后续 Flow / 定时任务；恢复与任务解析都可能按 `promptKey` 查定义，因此登记必须早于它们。启动清理处复用同一服务工厂调用 `purgeExpired(now)`，失败只记警告。

## 验证

```bash
pnpm -s exec vitest run src/domains/custom-agents src/app-hosts/linnya/agent-registry src/app-hosts/linnya/application/custom-agents src/app-hosts/linnya/application/run-resumption src/app-hosts/linnya/adapters/flow src/app-hosts/linnya/adapters/child-runs src/features/skills src/tools/skill
```
