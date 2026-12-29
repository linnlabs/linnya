# Conversation Control Bridge

本 adapter 把 `application/conversation-control/` 暴露为仅供本机 Linnya CLI 使用的 HTTP bridge，并负责当前 Desktop 或 CLI Runtime Host 实例的连接描述生命周期。它只做传输、安全和依赖装配，不拥有 Conversation 业务规则。

## 接口

固定命名空间：

```text
POST /api/v1/conversation-control/handshake
POST /api/v1/conversation-control/commands
```

`handshake` 返回协议版本、App 实例 ID、实际能力、源码根/分支/当前审计档位和请求/watch 上限；`commands` 使用共享 strict schema 接纳与返回命令。非法 JSON、超限 body、合同错误和 use-case 错误都投影为稳定 JSON，不落到 Express HTML 错误页。

握手能力由 [`LINNYA_CONVERSATION_CONTROL_CAPABILITIES`](./definitions/conversationControlBridge.ts) 定义，源码和生产 Host 都公告 `skills / send / models / projects / list / messages / status / resume / respond / stop / result / tools / commands / command_approvals`。

源码 Host 始终公告 `audit / audit_level`，`off` 只关闭新 run 的记录。生产 Host 不公告这两项能力，
use case 也会拒绝直接请求，提示“生产环境不提供审计”（见 [Audit](../../../../domains/audit/README.md)）。
router 和 use case 接收同一审计控制端口，每次握手读取实时默认档位，不保存启动时布尔值。

能力公告允许未来新增合法标识符，消费者忽略不认识的能力；命令 union 和响应 schema 仍然封闭且严格。改变既有协议语义必须升级 protocol，不能借能力扩展绕过合同校验。

连接描述、握手请求和握手响应都按 [`CONVERSATION_CONTROL_PROTOCOL_VERSION`](../../../../../packages/schemas/src/conversation-control/protocol.ts)
校验控制协议版本。版本不兼容时拒绝连接。URL 和连接文件名中的 `v1` 只标识稳定的发现地址。
源码 CLI 在业务命令前核对真实源码根，不一致时返回 `source_mismatch`。
`send` 和 `tools call` 可携带调用方名称 `executor_name`。命令审批默认只有用户能批准，
`command_approvals` 的 `list` 响应包含 `external_approval`，拒绝时可在 `reply` 中提供 `deny_reason`。
未经允许代批返回 `approval_requires_user`（HTTP 403）。
审批使用同一 Commands owner，API Server 只在鉴权路由就绪后启用控制端点，并在连接发布失败或停止时撤销。
关闭端点不自动批准或拒绝 pending，run 取消与 App owner 退出负责业务收口。

## 安全边界

- API Server 只绑定 `127.0.0.1`。
- CLI 使用独立的随机 256-bit session token；它不能访问 Renderer API，Renderer token 也不能访问 CLI 命名空间。
- 本机控制信任持有连接凭据的同一系统用户。`0700/0600` 隔离其他系统用户，不隔离同一用户的 Shell、文件工具或外部进程；持有 token 的调用方可以查看待审批并提交拒绝；提交批准还需要用户放开（见[控制用例](../../application/conversation-control/README.md#命令审批)），由 `createExternalCommandApprovalPort` 把命令权限设置与宿主启动放行接成该查询。
- Commands 的固定风险匹配用于请求操作者决定，不是对任意脚本的强隔离。CLI 不默认选项或自动批准；若需要抵抗受管工具自行取得控制凭据，必须另行设计跨工具、跨平台的隔离边界，不能只增加命令字符串黑名单。
- 鉴权位于 body parser 前，避免未授权大请求先占用解析资源。
- 诊断日志只记录命令名与收敛后的错误类型，不记录 token 或请求正文。
- bridge 只消费共享 command DTO，不能把 Flow 内部开关、HITL resume token 或数据库结构暴露为 wire。`resume` wire 只携带 exact run 与暂停 fence，并由 composition root 映射到 Flow 正式 continuation。

## 连接描述生命周期

源码 Desktop 与 CLI Runtime 默认文件为当前 checkout 的 `_dev_electron/runtime/conversation-control-v1.json`；
安装版保留用户级路径。`LINNYA_CLI_CONNECTION_FILE` 可覆盖发现路径。CLI 在握手后按实例身份配对，指定文件不改变配对规则。
Host 从实际代码 bundle 根解析真实路径与分支，不把 Workspace 数据根、profile 或启动 cwd 当成代码身份。
源码 CLI 根据自身入口找 checkout，只接受同一真实源码根的实例，没有本地连接时直接失败，不回退用户级连接。分支仅作诊断。随包或独立分发的 CLI 只接受安装版实例。
覆盖文件须位于专用运行目录，连接描述按当前用户权限保存，不提供 Agent 读取隔离。见[开发配置](../../../../../docs/development/env-local.md)。

descriptor owner 在 API Server 已绑定真实端口且 Conversation 路由装配成功后才原子发布文件。目录和文件权限分别为 `0700`、`0600`。撤销时只删除仍属于当前 `app_instance_id` 的文件，避免旧进程删除新实例刚发布的连接信息；Server 关闭时先撤销描述，再关闭 listener。异常退出遗留的文件不代表 owner 存活；新 Host 仍必须先取得 Workspace 排他锁，再用新实例 identity 原子替换。

## 安装版的 `linnya` 入口

安装版 Host 在连接描述发布成功后，把 `linnya` 入口脚本写到用户主目录的 `.linnya/bin/`
（macOS 为 `linnya`，Windows 为 `linnya.cmd`）。它用 App Server 自己所用的随包 Node 运行
`Resources/linnya-cli/` 里的 CLI bundle，供外部 Agent 的 Skill 调用。使用方式与边界见
[Linnya CLI §1.1](../../../../../apps/linnya-cli/README.md#11-安装版的-linnya-入口)。

- `functions/createInstalledCliLauncher.ts` 只负责生成路径与脚本文本；`orchestration/publishInstalledCliLauncher.ts`
  负责写入。内容不变时不写，变了才原子替换：外部 Agent 可能正在执行这个文件。
- 只有“安装版 + 使用默认用户级连接文件”的实例发布入口。源码运行和把连接文件改到别处的实例不写用户主目录。
- 入口不随 Host 退出撤销。它不含凭据，退出后保留才能让调用方立刻得到“未运行”的回执。
- Windows 批处理按系统代码页解码，脚本里不写用户主目录的字面路径，而用 `%USERPROFILE%` 相对形式，
  这样中文用户名不会被读坏。修改脚本文本时保持纯 ASCII。

## 依赖装配

`createLinnyaConversationControlUseCase.ts` 是 app-level composition root：把 Model Catalog、Provider Account、Flow、run registry、durable Conversation history、Tool runtime 与 Telemetry 安全查询映射到 use case 的窄 ports。Tool runtime 只用于读取 CLI allowlist 中工具的真实 schema；默认组包含长输出续读，临时开关控制联网工具。归档来源查询只向 [ToolOutputStore](../../../../tools/tool_output/README.md) 取得当前会话和实例验证后的工具名。开关与接纳规则由 application feature 持有；bridge 不修改 Web 配置或工具实现，也不开放任意注册工具。模型查询只投影安全选择事实，并复用正式模型运行可用性判断；业务条件、状态选择、审计聚合和结果语义必须留在 application feature 的 functions，HTTP router 只能完成 parse、调用与错误投影。

## 测试

```bash
pnpm exec vitest run \
  src/app-hosts/linnya/adapters/conversation-control-bridge/__tests__ \
  src/electron-main/services/apiServer.test.ts \
  src/electron-main/services/apiServer.lifecycle.test.ts
```

门禁覆盖真实 HTTP router、strict request/response、描述文件原子发布与权限、实例安全撤销、Renderer/CLI token 双向隔离，以及 API Server 启停生命周期（含安装版入口只在用户实例发布、退出后保留）。`installedCliLauncher.integration.test.ts` 按安装包的资源布局摆放已构建的 CLI bundle，真实执行入口脚本，覆盖未运行、连接后诊断与项目读写、拒绝无界面运行、App 被移走后的回执与重新发布，以及 macOS 上被沙箱拦截连接时的提示；它需要已构建的 bundle，随 `pnpm test:linnya-cli:bundle` 与平台构建 CI 运行。`src/electron-main/routes/conversationControlAuditCapability.integration.test.ts` 把 App Server 环境白名单、Audit 等级解析、运行时作用域与握手串起来，并用真实 CLI 进程验证 `off` 仍能读取审计、切档后握手和错误显示实时档位。`projectCliProcess.integration.test.ts` 使用真实 CLI 子进程、HTTP router 和 SQLite 验证项目写入、失败边界与持久化；不放入独立 CLI 包，以保持其与 Backend 的编译边界。普通 CLI 子进程测试见 `apps/linnya-cli/src/__integration-tests__/cliProcess.integration.test.ts`；无 Electron Runtime 的冷启动、并行、owner 竞争、重启和强制终止恢复见 `runtimeHostProcess.e2e.test.ts`。

`projects` 的 `list / get / create / update / delete` 委托 `domains/projects` 公开生命周期端口，
不复制项目规则或读取 SQL。列表返回 `project_id / name`；`get / create / update` 返回安全项目详情，
不包含软删除字段和物理路径。重名与不存在分别投影为 `project_name_conflict / project_not_found`，
HTTP 状态为 409 / 404，CLI 均退出 6。Project owner 提交后发布变更通知，创建和修改只刷新项目列表，不切换导航。
`delete` 要求 `confirm=true`，只委托 `deleteEmpty`；非空为 `project_not_empty`，受保护或数据库限制为 `project_delete_blocked`（HTTP 409 / CLI 6）。
成功只返回删除的 `project_id`，通知当前 Desktop 退出失效项目。系统角色设置、完整删除和 Workspace 管理不开放。


`skills` 为当前协议的追加 capability，复用同一鉴权、request/response parse 和错误投影。App composition 注入 Skills 的公开管理 port，Conversation use case 只转发并投影冲突，不拥有目录/文件规则。请求中的 source_directory 是本机绝对路径，不是远程上传或 Host 执行路径；Default Agent 不通过通用控制 token 写入 Skill。
