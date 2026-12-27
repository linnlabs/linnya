# Plugin CLI Shell Bridge

## 职责

本 use case 把父 Shell execution 中的 `linnya` 薄 client 调用连接到 Host 里的命令：内建命令归
[Core CLI](../core-cli/README.md)，插件命令归当前已启用的 `pluginCli` contribution。它解决的是跨 domain 编排，
不拥有子命令语义，也不建立第二套命令执行。

```text
Agent shell
  -> command owner / runner / OS Shell
  -> linnya native thin client（整行 argv）
  -> execution-scoped loopback endpoint
  -> resolveLinnyaCommandTarget：内建命令 | 插件 ID | 其余交给 Core CLI 说明
  -> invokePluginCliContribution
```

命令归谁由 `functions/resolveLinnyaCommandTarget.ts` 一处决定，外部终端入口用同一条规则：第一个词在内建目录里就归
Core CLI，否则是已注册的插件 ID 就归插件，插件收到的 argv 不含自己的 ID。插件 ID 不能与内建命令同名。

## 所有权边界

- 父 Shell 拥有 permission snapshot、approval、owner reservation、process handle、stdout/stderr、审计与 terminal。
- launcher adapter 只把原生 client 放成 `linnya` 一个程序，并将目录加入冻结 PATH。装了哪些插件不影响它。
- bridge 只拥有一次性 token、invocation lease、access plan 校验和 abort/draining。
- 插件拥有 argv parser、领域命令、exit code、stdout/stderr 与产物格式。
- execute context 的 `conversationId` 来自已授权父 execution 的冻结身份，不读取 argv 或模型自报值。internal-data 权限通过后，App 注入的只读 Conversation 查询解析 `projectId`；对话不是 Workspace 文件节点，插件不能用文件节点查询代替这个归属事实。`hostContext` 仍只在该权限通过后提供；旧 Host 未提供身份/项目时插件应明确说明能力缺失。
- standalone `entry.command` 是人/CI 的另一个宿主 adapter，不经过本 bridge。

禁止在 bridge 中新增 command reservation、审批记忆、输出存储、Renderer DTO、插件参数分支或第二个
Electron。Commands domain 和 Shell tool schema 不得出现 plugin ID 字段。

## 生命周期与权限

每个已授权 Shell execution 获得独立 endpoint/token 内部环境。token 在 prepared runtime `start()` 前无效；
父 execution terminal、stop、timeout、Agent run stop、conversation stop 或 App end 会撤销 token、abort 所有
invocation 并等待 lease 释放。Host 不把 token 写入 Agent 环境快照、Renderer、审计或普通工具结果；模型
主动执行 `env` 仍可能在本次 Shell 输出中看见它，因此安全边界是“仅当前 execution 可用的窄能力”，不是
对父 Shell 保密。

插件 `prepare` 只能解析 argv 和返回严格 access plan，不得接触 DB/worker。bridge 在 execute 前验证：

- internal data 声明 `none|required|write`，读取和写入都必须继承父 Shell 的 internal-data permission；
- `internalDataAccess: write` 另需父 Shell 的写入权限，拒绝发生在项目查询、DB/worker 访问之前；
- conversation files 声明 `none|read|write`，只读父 Shell 不得执行写入；只有显式读取或写入的命令获得 `stageConversationFile`。它收 `conversation:/…` 或相对会话目录的路径，不收绝对路径和越出会话目录的写法；在当前会话 admission 内流式复制到现有上传暂存区，上限 50 MiB；插件接纳前由 Host 清理，接纳后归任务清理，源文件不转交；
- `conversationDecisions: write` 只给内建命令，用来在自己对话的界面上提交、撤回或转交[决策卡](../conversation-decisions/README.md)。它不改用户的内容，也不让别的对话行动，所以只读父 Shell 也放行。转交还会读取被派对话的卡，另须 `internalDataAccess: required`。插件申报会被拒绝。
- 插件外部文件、网络、GUI 和本地 IPC 固定拒绝。仅内建提卡可为正文中的本机文件链接申报 `externalFiles` 读取。三档均沿用物理读取权限和操作系统边界。内建命令可异步读取已准入的对话目录内说明文件，按同一份正文申报和执行。准备阶段不会打开引用目标、读取项目或调用插件。

模型操作使用可选 `hostInference` 固定名单，并同时要求 internal-data/write 权限。只有 Host 已授信
的官方 CLI 可以走现有 contribution 准入；插件自报身份不能获得授权。bridge 在权限检查后创建
逐 invocation 推理 session，未声明操作拒绝，父取消传到真实请求，最终等待其清理再释放 lease。
四用途 snapshot 由父 Shell prepare 的独立主线程参数冻结，不写进 Commands launch、环境或审计；
metadata 命令不获得模型 snapshot 或推理能力。

## 共享执行规则

一次插件命令的执行规则只有一份：`orchestration/invokePluginCliContribution.ts`。它负责查找已启用的
contribution 并取得 invocation lease，调用 `prepare`，校验 access plan 与权限，再以冻结身份调用 `execute`，
并把取消、输出超限和未知异常归成稳定结果。调用方只提供 `PluginCliInvocationScope`：会话与运行身份、
会话目录、权限事实、是否提供 Host 推理和取消信号。

它有两个调用方，各自拥有身份与权限的来源：

- 本 bridge：身份与权限来自父 Shell execution 的冻结 launch，Host 推理按父 Shell 的用途 snapshot 提供；
- [外部终端入口](../linnya-command/README.md)：终端里直接运行的命令，权限来自那次无模型运行的冻结
  snapshot，Host 推理固定不可用。它在开始运行前先用 `inspectPluginCliContribution` 问一遍参数对不对、要读哪些文件。

只有外部终端入口在 scope 里带 `externalSender`（运行登记时冻结的入口与调用方自报名称），由这里原样放进
`execute` 的上下文，插件用它在自己的改动记录里标出执行者。本 bridge 不带：Shell 里运行命令的是 Linnya 自己的
Agent，即使那次运行是外部 `send` 发起的。它只用于显示，access plan 校验与权限判断都不读它。

申报写内部数据、且解析出项目的调用，`execute` 上下文另带 `recordDocumentChange`，插件在自己的提交事务里登记
改动写入操作记录（依赖里的 `actionLedger`，数据库连接由 Host 装配时绑定）。执行者由入口决定：外部终端入口在
scope 里给出 `actionActor`（那次 Host 工具调用记为 external，带运行身份）；本 bridge 不给，按
Host 冻结的运行编号查运行记录（`readStoredCommandActor`），与 Shell 里的内建命令相同。只读命令可用 `readCaller()` 查询具名 Agent，查看自己领取的行会保留已存活动时间。显式领取和写入都需申报写权限，Shell 里的格来源保留发起这条命令的工具调用编号。

新增入口时复用这份规则，不复制 access plan 校验或权限判断。

## 协议

v2 使用 `127.0.0.1` 随机端口、固定 route、独立 token header 和有界 NDJSON frame。插件结果的
`stdout + stderr` 按 UTF-8 bytes 共用 8 MiB 上限，bridge 以 64 KiB raw byte 分帧；Rust client 逐帧读取并原样
写回 stdout/stderr，不为完整响应再分配一份 body。最终以插件 exit code 退出。超过总预算会返回独立的
`output_limit_exceeded`，不得伪装成未知 runtime failure。

Rust client 逐项传输整行 argv，不解析命令，放不放得下由 Host 判断。结果预算属于 bridge transport，插件领域命令不应
自行复制一份字符数上限；如需输出更大的资产，应写入已授权的 conversation files，再在 stdout 返回引用。
transport/协议失败使用独立稳定错误和 exit code 70，不能伪装成插件领域失败。

未知异常必须经过 `PluginCliBridgeDiagnosticPort`：对 CLI 只返回稳定的 exit code 70、泛化文案和安全关联号；
App Host 内部记录关联号、失败阶段、父 execution identity、plugin/invocation identity 与真实异常。
禁止把 argv、token、host context、异常栈或异常正文放进 bridge frame。权限拒绝、插件 unavailable 和取消属于
已知业务结果，不记为未知异常。

## 测试门禁

至少覆盖 token start 前/terminal 后拒绝、真实 stdout/stderr/exit code、权限在 DB/worker 前拒绝、父 Shell
取消 invocation 并等待清理、插件 draining，以及真实 native client 到 bridge 的端到端调用。launcher 测试还要
证明只清理自己管理的文件，不递归删除用户文件。


插件 CLI execute context 的 `agentRunId` 与 `conversationId` 来自已授权父 Shell 的冻结 identity，`projectId` 由 Conversation owner 查询。它们不从 argv 或客户端 header 接纳。internalDataContext 仍只在原权限门禁通过后提供；新增身份字段不扩大数据库或网络权限。需要关联受管子结果的插件可使用 `@plugin/backend/childRunDelivery` 窄只读端口，而非直接查询 EventStore/RunRegistry 的表。

## 独立批次入口

接收方通过插件 CLI 贡献的可选 receiveBatch 注册同步批次处理，随插件启停。宿主只传项目、运行来源、连接和取消信号，不传 argv 或会话文件权限。提交、预览和查询合同见 packages/schemas/src/data-entry.ts。接收方负责目标归属、规则、去重、数据校验及正式回执。只有真实提交写操作记录，执行者为自动化。会话内通过插件命令提交时由插件计划声明数据录入，仍过原有访问审批，原调用方信息随批次保存。

定时命令从环境读取 LINNYA_DATA_ENTRY_URL 与 LINNYA_DATA_ENTRY_TOKEN。向该地址发送 JSON POST，Authorization 使用 Bearer 令牌。令牌仅在这次运行中有效，不能调用 Shell 桥，不得输出或存盘。外部程序沿用本机控制连接，向 /api/v1/conversation-control/data-entry/{projectId} 发送同样的请求，使用控制连接的 x-linnya-cli-token 请求头。两个入口都不需要对话，单次请求上限 10 MiB。应用未运行时外部入口不可用。

请求体必须提供 action、pluginId、targetId、ruleId、batchId。preview 和 commit 另需 rows 对象数组，receipt 查询不带数据行。请求体不接受执行者、权限、项目和调度身份。进程退出码、输出文本均不能当作提交凭据。未收到响应时保留原批次号并查询回执，只能以相同内容重送。

## 定时脚本投递消息

本次命令的环境变量 LINNYA_INBOX_URL 和 LINNYA_INBOX_TOKEN 用于向所属项目收件箱投递消息。采用与数据录入相同的 POST、Bearer 鉴权与运行期，负载为含 entries 数组的对象。两个地址属于同一次运行授权，不能用来读取收件箱或选择另一个项目。运行结束立即撤销。逐条确认规则见[外部工具投递](../../../../../apps/linnya-cli/README.md#外部工具投递项目消息)。原有数据录入的目标表、回执和插件边界保持独立。
