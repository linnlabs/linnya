# Linnya Conversation CLI

`linnya` 同时提供轻量命令行控制面和源码开发用的前台 Runtime
Host。源码普通命令只连接 CLI 所属源码工作目录的 Desktop 或 Runtime Backend，复用正式 Conversation
admission、Flow、持久化和 read model；`runtime start`
则在不启动 Electron 的情况下监督同一 App
Server 实现。两种入口都不让 CLI 直读 SQLite，也不创建每 Agent 一套 Backend。桌面安装包携带同一份控制命令，供外部 Agent 的 Skill 调用（见 §1.1）；`runtime start` 只在源码 checkout 中可用。

当前适用场景：开发环境中脚本化发消息、查询会话与消息、观察运行状态、处理
`awaiting_user`
与 Shell 命令审批、终止运行、读取最终回答、调用基础 Workspace 工具及临时开放的 Web 工具、运行项目与插件命令（文档版本、标签、定时任务、多维表格、演示稿、画布等），以及在没有 Electron 时启动可运行多个会话/Agent 的前台 Backend。

新版研究使用
`send --agent research_v1`，需显式项目和可用模型，与前端“研究”使用同一主 Agent 和通用子任务入口，普通请求允许开放查找资料。严格材料任务使用
`--research-scope-json JSON`（或 `--research-scope-file PATH`）：按 Research schema 声明
`question`、`reader`、`task_type`（open/fixed/update）、`materials` 和可选
`time_range`；fixed/update 必须有正式 Workspace 材料。原消息与 scope 分别保留：CLI 沿正式 options 传递
`research_scope`，Host 首次接纳后冻结为运行请求的
`researchScope`，不再强制调用旧
`research_run`。该参数仅映射研究入口，不开放任意工具；显式范围使用新会话，拒绝未绑定的历史/附件/编辑器上下文。普通入口交接可见历史和片段，但不把它们视为版本绑定的全文。材料范围通过研究系统提示和具体子任务请求传递，不是文件或网络权限沙箱；新研究不再使用专用提交/完成工具。流程与限制见
[Research 用例](../../src/app-hosts/linnya/application/research/README.md)。

Workspace 是整套数据的运行边界，可包含多个 Project。`runtime start --workspace` 接受物理数据根；普通命令先通过连接描述选中 Backend，再用 `--project` 选择项目。`workspace:/` 是指定项目内的文档路径，不是宿主目录。正式定义见[产品模型](../../docs/product-model-overview.md#20-workspaceproject-与导航上下文)。

## 1. 运行前提

- 仓库开发先用 `node --version` 核对 Node.js `>=24.18.0 <25`。`pnpm -s linnya:cli` 启动失败而没有输出时，去掉 `-s` 再看启动错误。App
  Server 始终使用仓库准备并校验过的固定 headless Node。
- 普通命令需要 Linnya Desktop 或 `linnya runtime start`
  已为目标 Workspace 启动 Backend。
- 在仓库内开发时已执行 `pnpm install`。

源码模式：

```bash
pnpm linnya:cli --version
pnpm linnya:cli models --pretty
pnpm linnya:cli list --limit 5
```

脚本消费 JSON 时使用 `pnpm --silent linnya:cli`
去掉 pnpm 横幅，或直接调用已构建的 `node apps/linnya-cli/bin/linnya.cjs`。

支持 `help / --help / -h`；pnpm 脚本后的可选 `--` 分隔符也可正常使用。

构建并运行独立 bundle：

```bash
pnpm build:linnya-cli
node apps/linnya-cli/bin/linnya.cjs help
node apps/linnya-cli/bin/linnya.cjs doctor --pretty
```

无 Electron 的源码 Runtime：

```bash
pnpm linnya:runtime --workspace <workspace-absolute-path>

# 也可以先构建，再直接运行 bundle
pnpm build:linnya-runtime
node apps/linnya-cli/bin/linnya.cjs runtime start \
  --workspace <workspace-absolute-path>
```

Runtime 在 stdout 输出一次 ready JSON 后保持前台运行；另一个终端中的普通
`linnya` 命令通过同一私有连接描述访问它。`--api-port 0`
是默认值，由 OS 选择空闲 loopback 端口；`--qdrant-port`
默认 0，同样由 OS 分配，多个工作目录无需手动分配端口。Runtime 与 Desktop 都加载本目录的 `.env.local`，默认连接文件同在 `_dev_electron/runtime/`。一个 Workspace 同时只允许一个 Desktop 或 CLI Runtime
owner，竞争启动以 `conversation_busy` 拒绝，不做隐式 attach、接管或另开数据库。

`build:linnya-runtime` 先按锁定清单准备并校验独立 Node 与 Qdrant，再编译 Backend、队列 Worker 与 CLI；
全新 checkout 不依赖曾经运行 Desktop 构建留下的 `extraResources`。进程 E2E 的独立入口
`test:linnya-runtime:e2e` 会先调用这个构建入口。平台 CI 已经完成同一工作流中的 Backend、Worker、CLI 和运行时资源构建时，
使用 `test:linnya-runtime:e2e:prepared` 只运行 E2E 本身，避免同一 job 重复构建。
重启回归在测试进程中控制真实管道的交付次序，核实关停确认到达时仍有诊断响应待写，并要求 CLI 与 Backend 正常退出。
生产关停不等待末条异步诊断。

关闭某个 `send/status`
客户端不会停止已接纳的 run。关闭 Runtime 终端、Ctrl+C 或 SIGTERM 会停止该 Runtime 拥有的 Backend、所有任务和子进程；CLI
launcher 被强制终止时，App Server 也会按 parent identity 收口并释放 Workspace
owner。这里没有 daemon、系统服务、开机启动或关闭 Linnya 后继续运行。

交互式 TTY 会在 stderr 呈现 shell command
approval，并只接受 Host 声明的选择；stdout 仍只保留机器可读 JSON。stdin/stderr 不是 TTY 时不创建终端 presenter，也不会自动批准。普通控制 CLI 可通过下述
`approvals / approval-reply` 访问同一个 Host 审批 owner，但默认只能查看和拒绝（见下文“谁能批准”）；普通 HITL 继续使用
`respond`，它与 Shell 审批是两条不同合同。

评测与自动化需要由脚本代批时，启动 Runtime 时加 `--allow-external-approval`。它只对这一次启动生效，
只在源码 Runtime 上存在，不写入任何设置。

Electron 的 `runAsNode` fuse 已关闭，不能把 Electron 可执行文件当作 CLI 的 Node 替代品；
源码与安装版都用项目固定的 Node 运行 CLI。

### 1.1 安装版的 `linnya` 入口

桌面安装包在 `Resources/linnya-cli/` 携带 `bin/linnya.cjs`、`dist/cli.cjs` 和 `dist/build.json`，
不含源码和 Runtime bundle。安装版 Desktop 每次启动、控制桥就绪后，在用户主目录发布一个固定入口：

| 平台 | 入口 |
| --- | --- |
| macOS | `~/.linnya/bin/linnya` |
| Windows | `%USERPROFILE%\.linnya\bin\linnya.cmd` |

入口用安装包里 App Server 所用的同一个 Node 运行随包 CLI，所以不要求用户另装 Node，命令集与源码
bundle 相同。它面向外部 Agent 的 Skill：Skill 只认这个固定位置，不关心 App 装在哪里。入口不进系统
`PATH`，也不提供给人手动敲命令用的安装或设置界面。

- 入口在 Desktop 退出后保留。这时调用立刻得到 `app_not_running`（退出码 3），不会挂起等待。
- 入口记录的是发布时的安装位置。移动或升级 App 后重新打开一次即刷新；位置没变时不重写文件。
  记录的位置上找不到 App 时，入口自己输出同样结构的 `app_not_running` 回执并说明原因。
- 入口不含连接凭据。凭据仍只在连接描述文件里，信任边界不变：同一系统用户（见 §6）。
- 源码运行不发布入口，继续使用 `pnpm linnya:cli`。把连接文件显式改到别处的实例（候选包验收、
  并行隔离）也不发布，避免把用户日常使用的入口改指向测试实例。
- 安装版拒绝 `runtime start`（`capability_unavailable`，退出码 7），也不公告审计能力。
- Desktop 升级后没有重启时，旧进程与新 CLI 的协议可能不一致，CLI 以退出码 4 说明双方协议并提示重开 Desktop。
- Windows 入口是批处理。经它传内联 JSON 会被 cmd 再解析一次，参数一律用 `--args-file` 等文件写法。

### 1.2 在外部 Agent 的沙箱里运行

CLI 通过本机 loopback 端口连接 App。外部 Agent 的命令沙箱默认会拦截这类连接，App 明明在运行却连不上：

| Agent | 默认情况 | 可连的最小放行 |
| --- | --- | --- |
| Claude Code | 默认不开沙箱，可连 | 开了沙箱模式时：`sandbox.network.allowLocalBinding: true`，或把 `linnya` 命令排除在沙箱外，或按提示同意在沙箱外运行 |
| Codex | 默认沙箱关闭网络，连不上 | 同意 `linnya` 命令在沙箱外运行并记住该前缀，或 `sandbox_workspace_write.network_access = true` |

以上为 macOS 实测（Codex 0.170 的沙箱、Claude Code 所用沙箱运行时 0.0.83）；Windows 与 Linux 尚未实测。
沙箱里连接描述文件读得到，被拦的是连接本身，系统返回 `connect EPERM`。CLI 把它与“App 没在运行”区分开：
返回 `transport_failure`（退出码 3），消息说明是沙箱拦截并要求在沙箱外重跑；这时不要重启 App。
只把 `localhost` 加进沙箱的域名白名单不够，因为沙箱让本机地址不走代理而直连。

独立分发必须同时携带 `bin/linnya.cjs`、`dist/cli.cjs` 和
`dist/build.json`。launcher 核对产物 SHA-256；在包含源码的仓库内还核对 CLI、公共 Schema、构建输入与锁文件的内容指纹。产物缺失、损坏或源码变更后未重建会以退出码 4 明确拒绝，不自动切换运行入口。版本号不变也能发现旧 bundle；指纹同时覆盖静态内联的 Schemas 与 Foundation 源码。`--version`
显示 `source` 或 bundle 指纹；`doctor`
只读显示 CLI 身份、所连 App 的真实源码目录、分支、当前审计默认档位、协议与能力，并在 `unavailable_capabilities` 列出握手缺席的能力及原因。源码 `off` 仍提供审计查询和切档能力，不打印连接 token 或描述文件。

### 1.3 让外部 Agent 学会用 Linnya（`agent-setup`）

外部 Agent 需要知道三件事：什么时候用 Linnya、命令入口在哪、完整用法去哪里取。这三件事写在一份很短的
技能里（正文是 `@app/schemas/agent-skill` 的唯一一份）。技能不重复命令手册，只让 Agent 运行
`linnya --help` 取当前版本的用法，所以 Linnya 升级后技能不过期。

| 做法 | 适用 | 怎么做 |
| --- | --- | --- |
| 复制提示词 | 任何能在这台电脑上运行命令的 Agent | Desktop 设置 → 外部 Agent → 复制提示词，发给 Agent。提示词让它运行 `linnya agent-setup skill`，把输出保存成自己的技能、规则或记忆 |
| 一键安装 | Claude Code、Codex、Antigravity | 同一页点安装，或运行 `linnya agent-setup install --agent <id>` |

一键安装只支持核对过技能目录的三家（2026-11 按各家文档与本机实际目录核对）：

| `--agent` | 全局（默认，`--scope global`） | 项目（`--scope project`，相对当前目录） |
| --- | --- | --- |
| `claude-code` | `~/.claude/skills/linnya/SKILL.md` | `.claude/skills/linnya/SKILL.md` |
| `codex` | `~/.codex/skills/linnya/SKILL.md` | `.agents/skills/linnya/SKILL.md` |
| `antigravity` | `~/.gemini/config/skills/linnya/SKILL.md` | `.agents/skills/linnya/SKILL.md` |

其余 Agent 各有自己的技能或规则目录，Linnya 不逐家追踪，统一走复制提示词。`agent-setup` 的两个动作都
不连接 App，App 没开也能用。

**不覆盖用户改动。** 安装写入的文件末尾有一行标记，记录正文的摘要。再次安装时：

| 已有文件 | 结果（`outcome`） |
| --- | --- |
| 没有 | `installed`，新建 |
| Linnya 装的，正文就是当前版本 | `up_to_date`，不写 |
| Linnya 装的旧版本，没人改过 | `updated`，换成当前版本 |
| 用户改过，或不是 Linnya 装的 | `kept_modified`，原样保留 |

标记只用来认出“这是 Linnya 装的、之后没人改过”，不是安全校验。换行被改成 CRLF 不算改动。

设置页的一键安装只装全局目录，规则相同；这台电脑上没有某个 Agent 的配置目录时不提供安装按钮。
设置页同时写明信任边界：装了技能的 Agent 能读写所有项目、能让 Linnya 里的 Agent 用用户配置的模型干活，
同一系统用户下的任何程序都能调用这条命令（见 §6）；外部 Agent 新建的定时任务，以及被它改过运行内容的任务，
要用户启用后才会运行。

## 2. 一个最小的 PPT 真实请求

所有 CLI `send`（包括已有会话的续写）必须显式提供非空
`--project`，缺失时在连接 Host 前以 `invalid_request`
拒绝。前端目前没有无项目会话入口，CLI 不应创建用户无法定位的会话。Slides
Agent 同样遵守此规则。请先取得真实项目 ID，并用它替换下方的
`<project-id>`；CLI 不会根据当前前端页面猜测项目。用 `projects list` 查询已有项目；空库可直接用
`projects create "演示文稿"` 创建，再将响应中的 `project.project_id` 传给 `send --project`。
创建项目只写入连接到的 Host 当前 Workspace，不创建另一套数据库或切换 Desktop 导航。

先查询当前 App 已经物化的模型。Chat 列表中的 `model_config_id` 可传给
`--model`，图片生成列表中的同名字段可传给 `--image-model`；`model_name`
只是供应商侧识别信息，不能替代本地选择身份：

```bash
pnpm linnya:cli models --pretty
```

`available=false` 会同时返回
`capability_missing / route_missing / credential_missing` 之一。查询和 `send`
共用同一可用性规则，因此不可用模型会在创建会话或运行前被拒绝。

先发送请求；成功回执只表示用户输入已经 durable
commit 且运行已被 Host 接纳，不表示 PPT 已完成：

```bash
pnpm linnya:cli send \
  "生成一份 3 页的极简产品介绍 PPT，包含封面、核心价值和下一步" \
  --project <project-id> \
  --agent slides_agent \
  --image-model chatgpt-subscription-gpt-image-2 \
  --reasoning medium
```

`--image-model`
只冻结这次请求使用的图片生成模型，不修改前端设置或会话偏好。为了让 Benchmark 可复现，向已有会话继续发送消息时也应显式重复该选项；省略时沿用 Agent 正常的图片模型解析规则。

从 JSON 回执保存 `receipt.conversation_id` 和 `receipt.run_id`，然后观察状态：

```bash
pnpm linnya:cli status <conversation-id> --run <run-id> --watch
```

`--watch` 输出 JSONL，只在状态快照变化时写一行。发现 `command_approvals`
中待回复请求、到达已收口 `paused`、`awaiting_user`
或任一终态后退出；仍在收口的暂停继续观察。因待回复的命令审批而返回、且当前只有用户本人能批准时，
`--watch` 以 `approval_requires_user`（退出码 9）结束，stderr 的 `message` 说明该请用户做什么：
这时调用方应转告用户并停下，不要轮询；允许代批时照常以 0 结束，由调用方用 `approvals` 与 `approval-reply` 处理。
恢复已收口暂停必须指定 exact run：

```bash
pnpm linnya:cli resume <conversation-id> --run <run-id>
```

CLI 会先读取该 run 的当前
`execution_id / updated_at`，再通过 Host 正式 continuation 提交同一暂停快照的 fence；它不调用
`send`、不创建
`user_input`，也不会把 HITL 当作普通暂停。若需要用户输入，使用状态帧中的
`pending_interaction.interaction_id`：

```bash
pnpm linnya:cli respond <conversation-id> \
  --interaction <interaction-id> \
  --approve
```

也可以选择 `--skip`、`--submit-json '<json>'` 或
`--modify-json '<json>'`，四者必须且只能选一个；后两者也可写成 `--submit-file PATH`、`--modify-file PATH`。响应成功后可以再次执行
`status --watch`。运行完成后精确读取该次运行的最终回答：

```bash
pnpm linnya:cli result <conversation-id> --run <run-id>
```

### Shell 命令审批

`status` 保留真实 run 生命周期；命令仍在等待启动时，可能是 `running`，但同时返回
`command_approvals`。每个请求给出 command、cwd、触发原因、允许选项，以及实际
`agent_run_id / origin_tool_call_id / command_execution_id`。根 run 的状态包含其 child
run 子树中的待处理请求，不能把根 run 身份当成子请求实际归属。

```bash
pnpm linnya:cli approvals <conversation-id> --run <root-or-child-run-id>
pnpm linnya:cli approval-reply <conversation-id> \
  --run <pending-agent-run-id> \
  --request <approval-request-id> \
  --choice deny --reason "keep that folder; write to scratch/ instead"
```

`approvals` 只读查询指定 run 及其子树；`approval-reply`
必须绑定请求的实际 run，选择 `allow_once`、`deny`，或请求明确提供的
`allow_for_conversation`。不提供默认选择，也没有“全部批准”。记忆放行的 token 前缀由 owner 展示和校验，CLI 不能提交新的命令、路径或权限。

#### 谁能批准

默认只有用户本人能批准命令：在 Desktop 的审批卡上，或在运行 `linnya runtime start` 的那个终端里。
外部调用方（包括驱动 Linnya 的外部 Agent）默认只能查看和拒绝。

- `approvals` 照实列出每个请求和它的可选项，另带 `external_approval`。`permitted: false` 时附一段 `message`：
  为什么不能代批、该请用户做什么。外部 Agent 应把它转告用户，然后等用户处理，不要反复提交。
- 这时提交 `allow_once` 或 `allow_for_conversation` 返回 `approval_requires_user`（退出码 9），`message` 与上面相同。
  请求不会被结算，仍然等用户决定；`status --watch` 照常能观察到它被处理。
- 外部发起的运行停下来等用户（批准命令，或回答提问）时，Desktop 会叫用户一声：窗口不在前台发系统通知，
  点通知打开那段对话；在前台则给一条应用内提示。侧栏该对话同时带“待审批 / 待回答”标记。
  源码 Runtime（`linnya runtime start`）没有桌面，不发通知，审批在启动它的终端里处理。
- `deny` 始终可以提交。`--reason`（最多 500 字符）会写进被拒命令交还给 Agent 的结果里，让它知道该换什么做法；
  理由只能跟 `deny` 一起给，不进入审计记录。
- 放开代批有两处，都由人决定：Desktop 的“设置 › 命令权限 › 允许命令行代为批准命令”（默认关，改动立即生效），
  或源码 Runtime 的 `--allow-external-approval`。控制命令里没有任何一条能改它们。
- 这是防误操作的默认值，不是安全边界：同一系统用户下的进程能改设置文件，改动在下次启动 App 时生效。

`awaiting_reply` 会让 `status --watch` 返回控制权；`processing`
表示已有客户端作答，继续观察。回复回执 `accepted`
只表示接纳，授权持久化和命令最终结果仍需观察原 run；不需要 `resume` 或再
`send`。后续 `status --watch` 使用最初发送回执里的 foreground root `run_id`；
`approval-reply --run` 使用的 child 身份不等于 `status`
支持的查询目标。Renderer 与 CLI 竞争回复时只有一次接纳，旧请求返回 `stale`
回执及退出码 6。回复传输失败不自动重试：先查询 exact 请求和原 run，避免把未确认回执当成未执行。

Shell 审批与 `respond --approve` 无关。`status` 和 `status --watch` 返回运行状态时必须包含
`run.command_approvals`。没有待审批请求时该字段为空数组，缺失字段表示响应不符合协议。

## 3. 命令

| 命令                               | 作用                                                              | 主要选项                                                                                               |
| ---------------------------------- | ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `runtime start`                    | 不启动 Electron，前台监督当前 Workspace 的唯一 App Server Backend | `--workspace`、`--api-port`、`--qdrant-port`、`--allow-external-approval`                              |
| `send <message>`                   | 新建会话并发送消息（标题取消息开头）；或向空闲的已有会话发送下一条消息 | `--project`（必填）、`--conversation`、`--agent`、`--model`、`--image-model`、`--reasoning`、`--executor`（[调用方名称](#标出是谁在调用)） |
| `models`                           | 查询可用于 `--model` 与 `--image-model` 的本地模型配置            | 无                                                                                                     |
| `projects [list]`                  | 查询当前 Workspace 的项目 ID 与名称 | 无 |
| `projects get <project-id>`        | 查询项目详情 | 无 |
| `projects create <name>`           | 创建普通项目 | `--description` |
| `projects update <project-id>`     | 修改项目名称或描述 | `--name`、`--description` |
| `projects delete <project-id>`     | 删除无持久关联的普通项目 | 必填 `--yes` |
| `agent-setup skill`                | 输出给外部 Agent 用的 Linnya 技能正文（Markdown，不是 JSON）；不连接 App | 无 |
| `agent-setup install`              | 把技能装进一个 Agent 的技能目录；已有副本被改过时保留（§1.3） | 必填 `--agent claude-code\|codex\|antigravity`；`--scope global\|project` |
| `doctor`                           | 只读核验 CLI 与运行中 App 的连接、身份、能力和缺席能力的原因      | `--pretty`                                                                                             |
| `list`                             | 查询已有会话                                                      | `--limit`、`--cursor`、`--search`、`--project`                                                         |
| `messages <conversation-id>`       | 按会话查询 durable 消息窗口                                       | `--limit`、`--before`、`--after`                                                                       |
| `status <conversation-id>`         | 查询当前或指定 root run 的状态                                    | `--run`、`--watch`、`--interval`、`--timeout`                                                          |
| `approvals <conversation-id>`      | 查询指定 run 及子树的 Shell 待处理请求                            | 必填 `--run`                                                                                           |
| `approval-reply <conversation-id>` | 精确回复 Shell 请求；默认只能拒绝                                 | 必填 `--run`（请求实际 run）、`--request`、`--choice`；拒绝时可加 `--reason`                           |
| `resume <conversation-id>`         | 精确恢复一个已收口 `paused` 原 run                                | 必填 `--run`；可选 `--timeout`（毫秒，默认 60000）                                                     |
| `respond <conversation-id>`        | 回应当前 `awaiting_user` 交互并继续同一 run                       | `--interaction`，以及一个 response 选项                                                                |
| `stop <conversation-id>`           | 终止 foreground root run，并等待真实终态结算                      | `--run`、`--reason`、`--timeout`（毫秒，默认 60000）                                                   |
| `result <conversation-id>`         | 读取指定或最近 terminal root run 的最终回答                       | `--run`                                                                                                |
| `audit <conversation-id>`          | 只读导出统一 Audit Domain 的安全执行摘要；App 未启用审计时拒绝    | `--run`                                                                                                |
| `tools list`                       | 列出 CLI 允许调用的 Workspace 工具名称与简介                      | 可带 `--project`，结果不变：工具在每个项目里都一样 |
| `tools describe <tool-name>`       | 查询一个 Workspace 工具的真实参数合同                             | 可带 `--project`，结果不变：工具在每个项目里都一样 |
| `tools call <tool-name>`           | 在绑定项目的会话中执行一次工具调用并等待结果。只给 `--project` 时按[工具调用的会话选择](#工具调用的会话选择)尝试续用，新会话标题为“调用方名称 · 时间” | `--conversation`、`--project`、`--new-session`、`--args-json` / `--args-file`、`--omit-args`、`--interval`、`--timeout`、`--executor` |
| `history` / `diff` / `restore <文档路径>` | [查询、比较和恢复文档版本](#查询比较和恢复文档版本) | `--project` 或 `--conversation`；其余见各自的 `--help` |
| `schema` / `props` / `query` / `links` / `changes` | [标签、字段、引用和改动记录](#标签字段引用和改动记录) | 同上 |
| `schedules <子命令>`               | [管理项目的定时任务](#管理定时任务)：查看、新建、修改、暂停、立即运行，读运行结果 | 同上 |
| `<插件> <子命令>`                  | [运行已启用插件的命令](#项目与插件命令)，例如 `base`、`slides`、`canvas` | 同上 |

`messages` 的游标属于整个会话，所以不提供 `--run`
过滤。按 run 精确读取结果应使用 `result --run`；客户端先分页再过滤会让
`has_more` 与实际结果不一致。

向已有 `--conversation` 发送消息时，省略 `--agent`
会继承该会话保存的 Agent；显式传入才修改选择。新会话省略时仍走产品默认选择，不猜测 Slides。

读取请求与握手默认等待 5 秒，接纳/响应/恢复/工具调用默认等待 60 秒；`resume --timeout`
与 `stop --timeout`
分别控制恢复接纳和停止结算等待。stop 未传 run 时先选择并固定一个活跃 foreground
root
run；网络响应丢失最多重试一次，始终使用同一 run、共用等待预算。重查已终止 run 会返回其真实终态，不会误停同会话的新 run。`status --watch`、`tools call` 与项目、插件命令的状态和消息查询在单次响应超时后继续轮询，直到总时限。工具接纳、状态和结果共用同一时限。应用断开时立即报错。写请求中只有指定运行的 stop 自动重试，工具调用本身不会重发。resume 的 fence 在首次接纳后即失效，响应丢失时应先用 exact
status 确认新的 execution，不能重复发送或自动推进。超时仅表示结果尚未确认，不代表 App 没有执行；错误会给出精确重查命令。watch 超时也不会停止后端运行。

CLI 与 Host 的控制协议版本以 [`CONVERSATION_CONTROL_PROTOCOL_VERSION`](../../packages/schemas/src/conversation-control/protocol.ts) 为准。
连接描述和握手都要校验协议版本。版本不兼容时 CLI 以退出码 4 拒绝连接，请同步更新 CLI 和 Host 并重启 Host。
握手中的 `capabilities` 允许追加能力，命令和响应仍按共享 schema 严格校验。

`send` 的单条消息上限是 200,000 个字符（按协议字符串长度计），由 App 握手的
`limits.max_message_chars` 正式声明。它只是 Conversation
CLI 的 Host 入口限制，不是 Linnkit 的 token 上限；最终模型输入仍由 Agent 的上下文预算统一计量和接纳。

`list` 不带 `--project` 时只查询无项目会话，不是全局列表。项目内会话必须先用
`projects` 取得项目 ID，再显式传入 `--project`；空结果不能证明其他项目没有会话。

### 独立文档评审

使用 `send --agent default --project <project-id> --model <model-config-id>`
在同项目的新会话中评价指定 Markdown。消息应明确目标、允许材料（或无）、读者、标准和新的评审输出路径，例如：

```bash
pnpm linnya:cli send "评价 workspace:/article.md。仅使用该正文，不联网或读取其他评审；目标读者为普通财经读者。逐项检查因果解释、限制条件与可读性，意见附正文原句，无法验证的事实标未验证。写入新的 workspace:/review-01.md，若已存在则换新文件名。写完回读确认。" --project <project-id> --agent default --model <model-config-id>
```

评价直接保存为 Markdown，使用普通文件工具显示和回读，不额外提交一份工具回执。新会话隔离生成对话的上下文，但不自动匿名，也不限制 Default
Agent 的联网或同项目文件访问权限；固定材料评审需在任务中声明范围，并用实际工具记录核查是否遵守。模型评价不等于事实核验。Benchmark 的运行采集与质量评价是两层：可用 Default
Agent 执行评审任务并保留会话，但普通评审文档不会自动进入 Benchmark，也不会自动变成质量分数；需显式关联被评正文版本和生成/评审运行。

### 3.1 调用工具

CLI 默认开放
`list_files / read_file / grep / write_file / edit_file` 和 `tool_output_read`。联网工具需显式开启。它不会接受 Shell 或任意注册工具；插件能力由[插件自己的命令](#项目与插件命令)提供，不套 `tools call`。`tools list`
只返回名称与简介；需要调用时再用 `tools describe`
读取 App 当前注册的完整正式 schema，避免为发现工具反复传输全部参数合同：

```bash
pnpm linnya:cli tools list --pretty
pnpm linnya:cli tools describe write_file --pretty

pnpm linnya:cli tools call list_files \
  --project <project-id> \
  --args-json '{}'

pnpm linnya:cli tools call read_file \
  --conversation <conversation-id> \
  --args-json '{"locator":"workspace:/notes.md"}'

pnpm linnya:cli tools call write_file \
  --project <project-id> \
  --args-json '{"locator":"workspace:/notes.md","content":"# Notes"}'
```

#### 标出是谁在调用

`send`、`tools call` 和项目、插件命令通过可选字段 `executor_name` 传递调用方名称，用户在对话里能看到这条消息“来自 Claude Code · CLI”，在项目概览的“来源”“最近修改”里能分清同一份文档是哪个 Agent 改的。

- Claude Code 和 Codex 由运行环境自动识别（分别是它们给子进程设置的 `CLAUDECODE`、`CODEX_THREAD_ID`），不用传参数。
- 其他 Agent 或脚本用 `--executor <名称>` 自己报，例如 `--executor "夜间整理脚本"`。显式指定优先于自动识别。
- 名称最多 40 个字符，单行，不能含控制字符或不可见的格式字符；不合规在连接前按用法错误拒绝（退出码 2）。
- 一个 Agent 在另一个 Agent 里运行时（例如 Claude Code 启动的 Codex）两边的标记都在，CLI 分不清是谁，不猜；需要区分就显式传 `--executor`。
- 识别不出也没有指定时不带名称，界面沿用“Linnya CLI”。
- 名称是调用方自报的显示标签，Linnya 核实不了，也不据此给任何权限：报成别的名字，能做的事和不报完全一样。
- 只给 `--project` 时按名称分会话：每个调用方只续用自己创建的那段 CLI 会话，Claude Code 和 Codex 先后调用同一项目会各进各的会话；报了名称和没报名称的也不混用。用 `--conversation` 显式接着别人的会话调用可以，这不改变那段会话属于谁。

`approval-reply`、`respond`、`stop` 等控制命令不带名称，它们不产生消息或文档改动。

`read_file` 的普通文本参数遵循 1-based 行窗口：`offset` 是起始行，`limit`
是最大行数；输出中的 `行号 |` 仅用于定位，编辑时不属于 `old_string`。结构化
`view="document"` 改用
`offset_chars/max_chars`。CLI 不重新解释这些字段，完整合同以
`tools describe read_file` 返回的 App 当前 schema 为准。

`tools call read_file` 无需配置模型。除了用 `workspace:` 或 inode 读取项目文档，也可以用
`conversation:` 读取当前会话工作目录中的文件，用 `file:` 读取当前系统用户有权访问的宿主文件。
读取已有会话的文件时，用 `--conversation` 指定该会话。[文件读取规则](../../src/app-hosts/linnya/application/file-read/README.md)仍然适用。
读取图片或用 `page_image` 查看 PDF 单页时，CLI 默认接收图片附件，将其写入系统临时目录，
并在 `attachment_files` 中返回本地路径和图片尺寸，供调用方查看。

工具会在创建运行前校验参数。非法 locator 或把 `write_file` 回执中的 inode 填进 locator 都会返回参数错误（退出码 2）。
使用回执 inode 时应传 `inode` 字段，locator 只接受明确的地址。

#### 工具调用的会话选择

`tools call` 与[项目、插件命令](#项目与插件命令)用同一套规则：

- 只传 `--project` 时，Host 先查看项目会话列表的前 50 条（含置顶会话），再从同一调用方创建、距上次活动不超过 30 分钟的 CLI 工具会话中选出最近活动的一段。该会话能接纳前台运行时就续用。找不到或该会话正忙时，直接新建一段前端可见的会话，不再向前找；几条命令同时发来时，挤不进同一段的也各自新建。
- `--project` 加 `--new-session` 总是新建。`--new-session` 不能与 `--conversation` 同用。
- 传 `--conversation` 时只用指定会话，继承它绑定的项目。会话不存在、未绑定项目或同时传入的 `--project` 与绑定不符时拒绝执行。两者都不传也会拒绝。

回执中的 `conversation_id` 是实际使用的会话。只有按项目自动续用时 `conversation_reused` 才为 `true`。需要接着读取同一目录里的文件时，用 `--conversation` 显式指定这次的 `conversation_id`。项目与插件命令的 stdout 没有这些字段，新建了会话时在 stderr 写出它的 ID。

`--args-file <path>` 从 UTF-8 JSON 文件读取整个工具参数对象，与 `--args-json`
互斥，适合大型 deck.js。所有 `--*-json` 选项都有对应的 `--*-file PATH`，两者互斥、解析规则相同；
Windows PowerShell 会去掉内联 JSON 参数里的双引号，在那里一律用文件写法。`--omit-args`
省略终端回显的 `tool.payload.args`，App 的工具卡和历史不变。结果含 error 级文档诊断时也返回退出码
`8`，即使源码保存成功。

`tools call`
不调用 LLM。它仍通过正式 Flow、ToolNode、ToolContext、权限、审计、pending
revision 和 Conversation
UI 投影执行，因此前端能看到这次工具调用的历史，写入行为也与 Linnya
Agent 使用同一工具时完全一致。CLI 会等待 run 和工具卡都完成：工具成功时把完整工具消息写到 stdout；工具自身返回 error 时把同一消息写到 stderr，并以退出码
`8` 结束。run 被取消（用户在界面停止、`linnya stop`，或插件正在安装/升级而取消了在途运行）时返回
`run_cancelled`（退出码 6），`message` 是取消原因，`retryable` 沿用 Host 对这次取消的判断；
插件升级取消的原因会说明可以重新发起。run 失败仍是 `internal_error`（退出码 8）。

#### 临时开放 Web

```bash
pnpm linnya:cli tools web on
pnpm linnya:cli tools web status
pnpm linnya:cli tools describe web_search
pnpm linnya:cli tools call web_search --project <project-id> \
  --args-json '{"query":"primary source for the research question"}'
# 沿用上一条回执的 conversation_id，正式引用、Evidence 和长输出都归属于该会话。
pnpm linnya:cli tools call web_read --conversation <conversation-id> \
  --args-json '{"url":"https://example.org/article"}'
pnpm linnya:cli tools web off
```

开关只在当前 Host 内存中生效，重启后关闭；不修改普通 Agent 的工具或 Web 服务设置。
开启后，`list / describe / call` 可访问 `web_search / web_read / image_search`；
关闭后隐藏并拒绝新的调用，已经接纳的运行正常完成或通过 `stop` 取消。
它是开发控制面的临时开放，不是同一系统用户之间的权限沙箱；所有连接同一 Host 的 CLI 共用该状态。

CLI 的 `web_search` 只允许普通搜索，`deep_search=true` 明确拒绝，以免启动使用 Linnya 模型额度的子运行。
外部 Agent 可自行执行多轮搜索和阅读。搜索服务仍使用当前 Linnya 配置，服务自身可能有费用。
现有 URL 安全、缓存、原文取得状态、引用与 Evidence 合同不变。

`tool_output_read` 始终可发现。Web 关闭时，只能续读归档清单验证为同会话、同工具实例的 `read_file` 输出。网页、其他工具和来源无法确认的归档都会在创建运行前被拒绝。Web 开启时按原有归属规则续读。

遇到正式 `observation_truncation` 时，带上原回执的 `--conversation`，按预览提示中的 `blob_id / offset` 续读。继续时照抄 `next_offset`，直到 `has_more=false`。这里按 UTF-16 字符计数，可以补齐被截断的单行。不要把它当作 `read_file` 的行号，也不要使用正文中的历史 blob 链接。
保存带引用的 Markdown 同样沿用该会话；只能引用工具实际返回的 `[@ref]`，不能自造来源编号。
这里只记录 Linnya 工具执行与产物，不会自动导入外部 Agent 的推理、模型 token 或评审记录。

外部 Agent 的 Skill 安装由该产品管理。可将内置 `deep-research` 及其 `references/` 原样复制到
外部产品支持的 Skill 目录，记录版本和文件哈希。资源读取和调用 Linnya CLI 的适配写在任务指令中，
不修改冻结的方法原文，也不把 OpenCode 等外部运行时接入生产 Agent 注册表。
例如 OpenCode 使用 `~/.config/opencode/skills/deep-research/SKILL.md`；任务明确要求先加载
`deep-research`，用其原生文件读取工具查看参考资源，再用 Linnya CLI 操作 Web 和 Workspace。
不要用 `send` 代替外部推理：`send` 会启动 Linnya 的 Agent 和模型，`tools call` 和项目、插件命令才是无模型入口。
`tools call` 不要求 Linnya 配置任何模型：新安装不预置模型，`linnya models` 为空时照样能读写文档。
这时 `send` 会以 `capability_unavailable`（退出码 7）拒绝，并提示改用 `tools call` 或请用户在设置的“对话模型”里添加模型。

### 项目与插件命令

`history`、`diff`、`restore`、`schema`、`props`、`query`、`links`、`changes`、`inbox`、`schedules`，以及每个已启用插件的 `linnya <插件> …`，在终端里直接运行。写法、帮助和报错与 Linnya Agent 在对话 Shell 里用的完全相同，只多一个 `--project ID`（或 `--conversation ID`）：

```bash
linnya history workspace:/report.md --project <project-id>
linnya base read rows workspace:/选题.base --limit 50 --project <project-id>
linnya base write batch workspace:/选题.base --file rows.json --project <project-id>
```

- **输出。** stdout 只有命令自己的输出，`--pretty` 只改 JSON 的缩进。输出里有 `conversation:/` 文件时，stderr 另给每个文件的本机路径；新建了会话时，stderr 写出它的 ID。
- **没做成。** stdout 为空，stderr 原样给出命令自己的说明；只有命令没跑起来（连不上、文件读不到、等待超时）才是终端的错误 JSON。退出码见 [§5](#5-输出与退出码)。
- **帮助。** 项目命令的 `--help` 不用打开 Linnya 也能看，插件命令的由运行中的 Linnya 回答。写错的参数当场得到正确写法，不建会话，也不留记录。
- **文件。** 命令要读的文件直接写本机路径，相对路径从终端当前目录算起。终端读出内容交给 Linnya，写进会话目录的 `inputs/<文件名>`（同名替换）再运行。`conversation:/` 开头的指会话里已有的文件。一条命令最多 8 份 UTF-8 文本。
- **终端自己的选项**（`--project`、`--conversation`、`--new-session`、`--executor`、`--timeout`、`--interval`、`--pretty`）放在命令之后任意位置，其余参数原样交给命令。参数里有和这些同名的内容时，写成 `--arg=值`。
- **权限。** 不调用 Linnya 的模型：要用模型的插件命令（例如知识库导入）以退出码 7 拒绝，改由 Linnya Agent 运行。权限取本次运行冻结的权限，内部数据访问关闭或只读档位时拒绝相应的命令。这个入口没有审批环节，要用户决定的以退出码 9 结束。
- **记录。** 执行仍是一次无模型的工具调用，[会话选择](#工具调用的会话选择)、调用方名称和前端可见的历史与 `tools call` 相同，对话里显示为一行命令。插件改动记录里的执行者就是 `--executor`（或自动识别）报的名称，例如画布改动组显示“Claude Code · CLI”。

执行规则见[外部终端运行 linnya 命令](../../src/app-hosts/linnya/application/linnya-command/README.md)。

演示稿的无模型流程：`tools call write_file` 写 `.slides` 源码（回执带编译诊断）→ `linnya slides inspect` 拿诊断、`linnya slides render` 拿每页截图 → `tools call edit_file` 修改后重复 → `linnya slides export` 得到可在 PowerPoint 里编辑的 `.pptx`。用户在编辑器里调过之后，`linnya history` 找最近一次源码写入的版本，再用 `linnya diff --from <n>` 对比到当前版，报告逐项列出编辑器改了哪页哪个对象、改前改后的值。加 `--out` 后完整 diff 写成文件，stderr 给出它的本机路径。重复写回与当前正式版完全一致的源码返回 `data.changed: false`，不增加版本。`export` 导出最近一次构建成功的版本，源码还有未通过的草稿时拒绝并说明。Slides 子命令、报告与退出码见 [`presentationCli/README.md`](../../packages/plugins/slides/src/backend/features/presentationCli/README.md)。

画布的无模型流程：先 `skills read canvas` 读操作合同，`tools call write_file` 新建 `.canvas`（只在新建时可用，已有画布不能整份覆盖），`linnya canvas read / show / find` 看结构，把操作数组写成本机文件后用 `linnya canvas apply workspace:/x.canvas --ops-file batch.json --request-id <稳定编号>` 提交，`arrange` 排布，`render` 取截图。同一执行者在同一会话里的改动累计成一个改动组，画布里显示执行者、可整组或逐卡撤回；同一会话里换了执行者另开一组。删除 20 张以上用户的卡或大范围移动返回 `pending`，用户在画布里点“允许”之前不生效，CLI 没有批准入口；之后用 `groups` 或 `receipt` 查结果。子命令与合同见 [Canvas README](../../packages/plugins/canvas/README.md#cli-与自动布局)。

### 请求用户一并确认

用 --project 指定项目，直接运行 linnya `needs list` 或 `needs confirm`。前者只列本项目，后者仅在用户于当前对话明确要求一并同意时使用。用户在 Linnya 窗口里核对、勾选和确认，终端不能直接提交答复。范围、排除和指定选项见[内建命令](../../src/app-hosts/linnya/application/core-cli/README.md#等用户处理的事)。

确认调用默认等待 60 秒，可用 `--timeout` 指定毫秒数。它会保持连接，停止、断开或超时都撤回未确认清单，已经由用户确认的操作继续执行。普通工具的等待超时只结束观察。

### 提交决策卡并读取答复

有几个方案需要用户选时，用 linnya `decisions create`，参数与[内建命令](../../src/app-hosts/linnya/application/core-cli/README.md#决策卡)相同。卡片进入该项目总览的“等你处理”，只有用户能在 Linnya 里作答。

- 需要在终端等待用户答复时，把 `linnya decisions wait <卡片编号>` 放到后台运行。它不使用模型，没有时间上限。用户答复时输出所选方案和补充说明，以退出码 0 结束。卡片撤回或被替换时以退出码 6 结束。
- 开始等待时须能连上 App 且编号正确，否则当场报错。之后 App 退出或重启时它继续等，重新打开后自动接上。
- `wait` 只向调用它的终端输出结果，不会启动 Agent 或向对话发送消息。等待进程退出后，可用 `decisions list` 补读。
- 没有在后台等待时，用 `decisions show <卡片编号>` 读取。`decisions list` 会列出当前项目里等用户决定的卡，以及答复还没读取的卡。不要循环查询。
- 卡片按项目查找，换一段工具对话也能读到先前提的卡。
- 说明较长时，把正文写进文件，用 `--body-file` 传入。正文引用图片时，先运行一次 `decisions list`，把图片复制到回执的 `conversation_directory`，再用 `--conversation` 指定同一个 `conversation_id` 提卡。
- `decisions answer` 和 `decisions forward` 只供 Linnya 里的主控使用，在终端调用会被拒绝（退出码 77）。

### 查询、比较和恢复文档版本

路径用 `workspace:/` 地址，也可用同一项目下的 Workspace inode。

- 先用 `history <文档路径> [--limit N]` 取仍保留的已提交版本。界面会精选恢复点，命令行按编号降序列出，默认最多 50 条。清理会留下编号空洞，使用实际的 `order`。
- 用 `diff <文档路径> --from <编号> [--to <编号>]` 比较，省略终点表示当前版。`--from prev` 或 `--from previous` 选择终点之前最近的保留版本，也可直接省略 `--from`。加 `--raw` 核对原始投影，结果看 `stats.changed`。
- 仅在用户明确要求时执行恢复。例如 `linnya restore workspace:/deck.slides --to 1 --yes --project ID`。`--yes` 确认替换当前内容，仍须通过会话的内部数据写权限检查。新版本立即生效，返回 `current.order`、`current.versionId` 与 `current.restoredFrom`。再查 `history` 可见 `revisionKind: restore` 与来源身份和时间。普通写回无法留下恢复来源。
- 文档评论用 `linnya comments list workspace:/notes.md --project ID` 查看，`show` 看一条，`reply` / `add` / `delete` 写评论；`--text` 支持多行，长文字用当前会话目录里的文件配 `--text-file`。`--quote` 只评论几个字，`--at` 用 Markdown 块短编号或文档类型自己的编号。`list/show` 只读，写操作需要内部数据写权限；标为已解决、重新打开、修改和撤回只有用户能在应用里做。外部调用方的 `--executor` 名称会记在评论作者上，没报名称的能写不能删。

演示稿恢复会清掉失败草稿。Markdown 只能恢复已提交正文，有待审修改时先请用户在应用中处理。画布沿用应用内的分组撤回和带编辑会话的恢复流程。保留策略不变，最近五版之外的版本可能被间隔清理。

查不到文档、已删除或跨项目返回 `document_not_found`，目标不存在或已清理返回 `version_not_found`。目标就是当前版、恢复期间当前版已换或 Markdown 仍有待审修改时返回 `version_conflict`。停止写入并核对历史，不猜编号。具体失败码见 [Core CLI](../../src/app-hosts/linnya/application/core-cli/README.md#文档历史比较与恢复)。

### 标签、字段、引用和改动记录

- `schema` 查看和管理标签与字段。它们整个工作区共用，改名、合并、删除会影响所有项目，不加 `--yes` 只预览影响，执行后可用 `linnya schema undo` 整批撤回。
- `props` 读写一份文档的标签和字段值，`query` 按标签和字段值找文档，`links` 查文档之间的引用。
- `changes` 列出谁在什么时候改了项目里的哪些文档，外部调用方也在其中。

参数见各自的 `--help`，规则见 [Core CLI](../../src/app-hosts/linnya/application/core-cli/README.md)。

### 管理定时任务

外部 Agent 可以查看、新建、修改、暂停和立即运行一个项目的定时任务，并读每次运行的结果。脚本任务不用模型，适合步骤固定的事，例如按时把数据写进多维表格。典型过程：

```bash
linnya schedules folder --project <project-id>            # 脚本该放在哪个文件夹
# 把 sales.mjs 写进那个文件夹，先自己跑通
linnya schedules create --name 每日销售 --cron "0 8 * * *" --entry sales.mjs --project <project-id>
# 请用户在 Linnya 的“定时任务”里启用
linnya schedules run-now <task-id> --project <project-id>
linnya schedules runs <task-id> --project <project-id>    # 退出码、错误文字、写进表格的回执
```

- **由用户启用。** 新建的任务是关的，状态 `awaiting_enable`，Linnya 会提示用户。改了运行内容（脚本、程序、参数、工作目录、时限、提示词、Agent、模型或更高的权限）也会回到这个状态。只改名称、时间和暂停直接生效，但跑完的一次性任务换了时间也要用户再启用。
- 启用前的 `run-now`、对关着的任务 `resume`、删除，都以退出码 9 拒绝：告诉用户去做什么，不要重试或轮询。启用后可以自己 `run-now`。
- 权限最高到标准。命令只看得到 `--project` 指定的项目。
- 改脚本文件的内容不用重新启用，任务只记脚本的位置。能写这个文件夹的人就能改变下一次运行的内容。
- 到点运行需要 Linnya 开着。返回里的 `notice` 会说明到点不会运行的原因：任务关着、一次性任务已经跑完，或这个 Linnya 没开定时器（开发环境默认不开）。改好脚本、试跑成功不等于任务已经打开。

全部选项、时间写法和脚本要求在 `linnya schedules --help`。规则由[定时任务](../../src/app-hosts/linnya/application/scheduled-tasks/README.md#外部调用方)执行，与怎么调用无关。

### 与对话 Shell 里的 `linnya` 是同一棵命令树

Linnya Agent 在对话的 Shell 里也用 `linnya`（见 [Agent Shell 内建 CLI](../../src/app-hosts/linnya/application/core-cli/README.md)）。两边共用一份命令目录
（`@app/schemas/linnya-commands`）：`linnya --help` 分别列出从终端驱动 Linnya 的命令、两边写法相同的项目命令和插件命令，并写明哪些只在对话里可用。

在终端里调用只在对话里可用的命令（例如 `linnya palette`）返回用法错误（退出码 2），说明它在哪里可用，
并提示用 `linnya send` 请 Linnya Agent 去做。

### 3.2 与独立 Slides CLI 的区别

| 入口 | 适用调用方 | 当前职责 | 是否依赖正在运行的 Linnya |
| --- | --- | --- | --- |
| `linnya slides ...` | 对话里的 Linnya Agent，终端里的外部 Agent、脚本、人 | 在 App 内执行 Slides `inspect / render / export / fonts`；`.slides` 源码用文件工具读写 | 是（Desktop 或 CLI Runtime） |
| `pnpm slides:cli -- ...` / 插件 `entry.command` | 外部 Agent、人、CI | Standalone Slides 只读诊断、检查图与字体查询，不能导出 | 否；自行提供数据库和输出目录 |

需要脱离 App 做只读检查或渲染时才用独立 Slides CLI。完整参数与运行环境见
[`presentationCli/README.md`](../../packages/plugins/slides/src/backend/features/presentationCli/README.md)。

`audit <conversation-id> [--run ID]`
是查询和导出入口；`audit level [off|behavior|response|stream]` 查询或修改所连源码实例的新 run 默认档位。两者都复用同一 Audit Domain，不新增 recorder。查询从 RunRegistry 读取权威 run/Agent/终态，从统一 Audit
Domain 所写的 EventStore 配对 durable tool decision/output，并复用 Command
Audit 区分 Tool error 与 Shell 子进程非零退出。`tool_pairing.complete` 及
`paired / decision_missing / terminal_missing / duplicate_terminal`
可直接判断是否存在永久 loading 对应的事实缺口；realtime-only `tool_process`
不会被冒充为历史开始时间。模型、canonical token usage、工具耗时、context
compaction 与 run terminal 观测来自 Telemetry。压缩部分按 root / child
run 返回全部观测数、真实 Provider attempt 数、完成数和 Provider actual
usage 覆盖，并展示护栏、触发水位、前后 token、请求耗时与 cache read。每条明细的
`generation_attempted`
直接说明是否已经发出 Provider 请求；发送前的容量或护栏阻断仍计入观测与 outcome，但不计入
`attempts` 或 `missing_usage_calls`。run terminal 部分返回
`steps_used / max_steps / terminal_reason`。输出不包含 prompt、回答或摘要正文、工具参数、工具输出或原始错误正文。Telemetry 默认保留 7 天且写入失败不阻断任务，因此 Telemetry 部分明确标记为
`best_effort`；真实调用缺少 usage 时，`missing_usage_calls` 也不会被补成 0。

`llm_responses` 按 RunRegistry 的真实 root/child 范围返回已保存的 Provider attempt
结果：审计 event/envelope ID、attempt/trace/model ID、时间、outcome，以及失败的
`kind/code/retryable`。它不读取日志、模型正文或 Provider diagnostics。
`retryable` 只描述当次错误分类，不表示现在可重试；观测条数不是重试次数，历史最后一次
失败也不是当前暂停原因的证明。当前 response 事实没有 execution ID，输出明确标记
`execution_attribution=unavailable`，不能把恢复前后的 attempt 猜分到 execution。

这部分始终标记 `best_effort`：只有 response/stream 等级产生，保留 7 天，每 run 每次
execution 最多 64 条/1 MiB，且可能写入失败。没有记录的 run 标记 `evidence=unavailable`；
历史未开启、过期和容量丢弃无法从现有事实区分，`missing_or_dropped_attempts=unknown`，
不能把空列表解释成没有失败，也不能仅凭 64 条断言已触发上限。
CLI 按共享 schema 严格校验 `audit` 响应。

源码开发可直接运行 `pnpm linnya:cli audit level behavior` 开启行为审计；不带档位的
`pnpm linnya:cli audit level` 显示当前默认值。可选档位为 `off / behavior / response / stream`。
切档只影响当前连接实例中新接纳的 root run，不影响其他工作目录。运行中的 run、暂停/HITL 后继续的同一个 run、
它的 child 以及延迟回报的 Shell 终态均保留原档位；同一会话下一次新 run 才采用新默认值。

实例开关仅在内存中生效。重启后重新读取本目录 `.env.local` 的 `LINNYA_AUDIT_LEVEL`，未设置则为 `off`；
显式进程环境优先。Desktop 与 `linnya runtime start` 使用同一规则。CLI 不改配置文件。
开启前的 run 不补录；关闭后仍可用原来的 `audit <conversation-id> --run ID` 读取已保存事实，查询只访问所连 Host 自己的数据库。

生产 Host 不公告 `audit / audit_level`，直接调用控制入口也返回 `capability_unavailable`：
“生产环境不提供审计”。源码 CLI 显式指向安装版会先在连接阶段以 `source_mismatch` 拒绝。

源码 CLI 根据自身入口所在的 checkout 定位实例（不采用 Shell 会话的工作目录），默认读取该目录下
`_dev_electron/runtime/conversation-control-v1.json`。例如在 `linnya-slides` 运行 `pnpm linnya:cli` 就只连接该 checkout。
本目录没有实例或连接已过期时直接报错，不读取用户级连接作回退。
`LINNYA_CLI_CONNECTION_FILE` 仍可覆盖发现路径，但 App 握手报告的真实源码根必须与 CLI 一致；
符号链接与 Windows 8.3 短名经原生 realpath 归一后比较目录；bundle 校验失败时的 `connection.source_root` 也遵守此规则。分支名只用于诊断，不用来认定实例相同。细节见[开发配置](../../docs/development/env-local.md#多工作目录并行开发)。

## 4. 状态与控制语义

CLI 公开的运行状态是：

```text
pending -> running -> awaiting_user -> running -> completed | failed | cancelled
```

- 没有主动 `pause` 命令。
- `awaiting_user` 是 Runtime 被动等待，不是人为暂停；通过 `respond` 继续。
- `paused` 保留原 run 的断点，不是失败终态；已收口后可用 `resume --run`
  精确恢复。该命令复用原 `run_id / turn_id` 并取得新
  `execution_id`，不创建用户消息。`pause.reason=tool.protocol_fuse`
  表示连续工具参数错误；先查看最近工具错误，确认正确合同后再恢复。`tool_reconciliation_required`
  表示未知副作用需正式 owner 对账；恢复仍会被 Graph 对账门禁阻止，CLI 不重放调用或越过 owner。`execution_interrupted`
  则是未分类中断，需要进一步诊断。原因来自持久 RunRegistry，不解析日志或原始错误正文。
- `stop` 是唯一主动中断动作。它会等待 Host 的取消完成屏障，并返回真实的
  `cancelled`、`completed` 或 `failed`
  结算，避免把“已发取消请求”误报成“已经取消”。
- `command_approvals` 是 Commands owner 的实时等待投影，不把 Shell 等待伪装成
  `awaiting_user` checkpoint；工具和 run 的生命周期继续由各自 owner 结算。
- `status`
  不虚构百分比。生命周期来自 RunRegistry；运行中的节点与累计步数来自同一 activation 已持久化的 Graph 执行快照，交互、错误和结果可用性继续由各自 owner 投影。
- `send` 返回后该短命客户端可以退出，后台运行归当前 Desktop 或 CLI Runtime
  Host 所有。Runtime Host 自己退出时会收口其拥有的运行。

对已有会话执行 `send --conversation <id>` 时，如果该会话已有 active foreground
run，会得到 `conversation_busy`，不会并发写入第二条 foreground 主链。

后续新消息 `send --conversation <id> --project <project-id>`
必须再次指定项目，由 Host 校验与持久化绑定一致；不能借此迁移会话。审批
`respond <id>` 仍可继承项目；`resume` 使用原 run 的 durable
descriptor 与 checkpoint。历史无项目会话保留查询、结果导出和停止能力，但不能通过 CLI
`send` 继续发送。此限制属于 CLI 入口政策，不改变其他客户端的 Host wire
contract，也不借此调整全局工具权限。

## 5. 输出与退出码

普通成功命令向 stdout 写一个 JSON 值；`--pretty`
只改变普通命令的缩进。`status --watch` 向 stdout 写 JSONL，不能与 `--pretty`
组合。[项目与插件命令](#项目与插件命令)的 stdout 是命令自己的输出，没做成时 stderr 是它自己的说明。
其余失败（参数、请求、传输）向 stderr 写一个稳定 JSON 值；审批竞争的 `stale`
则保留 stdout 正式回执并退出 6：

```json
{
  "schema_version": 1,
  "ok": false,
  "command": "send",
  "error": { "code": "conversation_busy", "message": "...", "retryable": true }
}
```

终端自己的命令或选项写错时，`message` 第一行说明哪里不对，后面附上正确写法；认得出是哪个子命令就只附它那一种。

退出码：

|  码 | 含义                                            |
| --: | ----------------------------------------------- |
| `0` | 成功                                            |
| `2` | 参数或请求合同错误                              |
| `3` | App 未运行、目录不一致、连接描述过期、本地传输失败或连接被 Agent 沙箱拦截 |
| `4` | CLI 与 App 协议不兼容                           |
| `5` | 未授权                                          |
| `6` | 目标或状态冲突，例如项目重名、不存在、busy、run/interaction 不匹配、等待的 run 被取消，或项目、插件命令没做成 |
| `7` | 当前 App 版本未提供请求的能力，或这条插件命令不能从终端运行（要用模型） |
| `8` | Host 或 CLI 内部错误，或 `tools call` 的工具报错 |
| `9` | 这一步只有用户本人能做（批准命令，启用或删除定时任务）；转告用户，不要重试 |

项目与插件命令自己的退出码换成上面几个：2 仍是 2，69 是 7，70 是 8，77 是 9，其余非 0 的都是 6。具体错误码写在命令自己的说明里。

Benchmark 应把 CLI 当作子进程，解析 stdout 的 JSON/JSONL，并用退出码分类失败；不要复制 CLI 的连接协议，也不要直接访问数据库。

## 6. 本地连接与安全

源码 Desktop 与 CLI Runtime 默认在各自 checkout 的 `_dev_electron/runtime/conversation-control-v1.json`
原子发布连接描述。安装版使用 `~/.linnya/runtime/conversation-control-v1.json`，随包 CLI（§1.1）与其他脱离源码
checkout 分发的独立 CLI 读取这个用户级默认路径。源码 CLI 不回退到该路径。

`LINNYA_CLI_CONNECTION_FILE` 只指定连接文件。执行命令前，CLI 按握手返回的实例身份配对：
源码 CLI 只连接同一真实源码目录的开发实例，随包和脱离源码目录的独立 CLI 只连接安装版实例。
即使从开发终端继承了连接文件路径，身份不符也会返回 `source_mismatch`（退出码 3），不执行命令、不改连别的实例。
使用隔离连接文件验收安装包时，仍可用该包的 CLI 连接对应安装版。目录权限为
`0700`，文件权限为
`0600`；文件包含 loopback 地址、实际端口、App 实例 ID 和随机 session
token。Host 正常退出会撤销自己发布的描述文件；异常终止后新 owner 会以 Workspace 排他锁和实例身份安全替换陈旧描述。

CLI token 只允许访问 `/api/v1/conversation-control/*`，Renderer
token 也不能访问该命名空间。token 在 body
parser 前校验，不写入普通日志。CLI 连接时还会校验协议版本、握手返回的 App 实例 ID、真实源码根和能力上限，避免使用陈旧文件连到另一个进程。

所有 CLI 错误都携带 `connection`，包含 CLI 源码根/分支、连接状态和已核验的 App 身份/档位。握手前的错误没有实时实例信息，`instance=null`，不能把未知档位写成 `off`。目录拒绝时保留双方目录；`doctor.app` 展示匹配后的实例信息。

## 7. CLI 自身怎么测试

日常修改至少运行：

```bash
pnpm typecheck:linnya-cli
pnpm test:linnya-cli
pnpm test:linnya-cli:bundle
pnpm test:linnya-runtime:e2e
```

测试按真实风险分层：

| 层                      | 证明什么                                                                                                                                         |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| schema 合同             | 非法字段与组合被拒，状态、回执和错误 wire 保持 strict                                                                                            |
| parser / orchestration  | 命令映射、JSON 响应、退出码、watch 去重与停止条件正确                                                                                            |
| CLI 进程集成            | 真实 Node 子进程连接脚本化 HTTP bridge，验证 stdout/stderr、JSONL 和稳定退出码                                                                   |
| Project bridge 集成 | 真实 CLI → HTTP router → Project SQLite，覆盖空库读取、创建、修改、重名/不存在、写入事件与重开数据库 |
| Runtime 进程 E2E        | 构建后的 CLI → 固定 Node App Server → 临时 SQLite/Qdrant，验证无 Electron 冷启动、不同 Agent 并行、唯一 Workspace owner、正常/异常退出、dotenv 默认、本目录连接发布、并行实例切档隔离与历史重启 |
| Host use case 集成      | send durable acceptance、busy、HITL resume、stop settlement、run 精确结果读取                                                                    |
| ApiServer / bridge 集成 | token 双向隔离、loopback、描述文件权限和生命周期、稳定 HTTP 错误                                                                                 |
| 真实 App smoke          | 穿过实际 Linnya App、模型、Slides Agent 与 PPT 工具链，验证产品可用性                                                                            |

Runtime 进程 E2E 同时隔离 Workspace 和 AppData。测试通过显式 Runtime module / development root 使用临时目录，只复用本次构建资产，不能读取开发者的命令权限设置或凭据；只传 `--workspace` 不足以隔离 AppData。

前三层不能替代 Host/bridge，Host/bridge 也不能替代真实模型 smoke。真实 App 验收建议按本 README
§2 跑一个 3 页 PPT，并传入专门用于验收的 Workspace
`--project`：保存回执，关闭首个 CLI 进程后继续 watch；若出现 `awaiting_user`
就 respond；完成后用同一 `run_id`
取 result。审批回归请求应明确包含“提交计划并等待确认”，用来验证 `--approve`
后 Agent 识别等待条件已经满足、不会重复索要同一确认。另补一个运行中 `stop --run`
场景，确认返回 terminal settlement。

## 8. 维护边界

- Wire DTO 与版本：`packages/schemas/src/conversation-control/`。
- 产品业务编排：`src/app-hosts/linnya/application/conversation-control/`。
- 模型运行可用性：`src/app-hosts/linnya/application/model-runtime-availability/`。
- 本地 HTTP、鉴权与连接描述：`src/app-hosts/linnya/adapters/conversation-control-bridge/`。
- 普通 CLI 命令只负责参数、连接、输出和 watch；Runtime
  launcher 只动态加载带版本的 Host
  bundle。两者都不能导入 Flow、数据库或 Electron 内部实现。

CLI 新能力应先成为 Host application use case 的窄 public
contract，再通过 bridge 暴露，最后接入命令；不能从 CLI 直接绕过现有控制面。

Workspace 五件套的参数、locator 与 pending revision 语义见
[`src/tools/workspace/README.md`](../../src/tools/workspace/README.md)。

写入后若构建失败，文档可能保存为 draft；`read_file` 的 `sourceOrigin: draft`
表示当前草稿源码，而版本 ID/编号仍对应最后成功 revision。这不代表成功构建；请结合 error
diagnostics 与 build failure 判断，并在修复后重新写入。

### 按 Agent 好用、好懂来设计

这套命令主要由 Agent 使用，目标是只看帮助和技能就能一次用对。新增或修改命令时对照：

- **写法**：同一条命令在对话 Shell 和外部终端里相同，终端只多 `--project` 这类自己的选项。
- **结果**：stdout 就是命令的结果，解析一次就能用。
- **帮助**：`<命令> --help` 只讲这条命令，写全选项和规则，带能照抄的例子。
- **报错**：写错时给出正确写法；只有用户能做的事，写明用户去哪里做。
- **验证**：让没有背景的 Agent 只靠帮助和技能完成一次真实任务，记下用错几次、错在哪里。

`palette` 和 `image` 还只能在对话里用，其余项目命令和插件命令已按这几条统一。

### 项目管理

先运行 `pnpm --silent linnya:cli projects`，从响应的 `projects[].project_id`
选择 `tools call --project` 或 `send --project`
的目标。裸 `projects` 等价于 `projects list`，空库返回空列表，不隐式创建默认项目。
生命周期由 Backend 的 [Project domain](../../src/domains/projects/README.md) 负责，CLI 不直接访问数据库。

`projects create <name> [--description TEXT]` 创建普通项目；`projects get <project-id>` 查询详情；
`projects update <project-id> [--name NAME] [--description TEXT]` 修改名称或描述。
名称去除首尾空白后必须非空，按现有数据库规则精确匹配重名。更新至少提供一个字段；
省略描述表示不修改，`--description=""` 或 `--description ''` 表示清空描述。

查询详情、创建和修改返回 `project`，含 `project_id`、名称、描述、图标、系统角色、`can_delete` 和时间戳，
不含数据库路径或软删除字段。创建不能指定系统角色；`can_delete` 沿用项目角色规则，
不代表项目没有关联内容。CLI 不提供 Workspace 创建/切换或隐式当前项目设置。

创建或修改成功后通知 Desktop 刷新项目列表；当前导航、草稿和文档保持原状。重名返回
`project_name_conflict`，不存在返回 `project_not_found`，两者退出码均为 6；非法参数退出码为 2。
项目写入失败或响应丢失不会自动重试：先用 `projects list/get` 检查实际状态，再决定下一次操作。

`projects` 的请求和成功响应都必须带 `action`。只有 CLI 参数层会把裸命令转换为 `list`，Host 拒绝缺少 `action` 的请求。
真实链路测试位于 `src/app-hosts/linnya/adapters/conversation-control-bridge/__tests__/projectCliProcess.integration.test.ts`；
Runtime E2E 另验证空项目删除、有会话项目拒绝删除、重启后的项目与历史一致性。

`projects delete <project-id> --yes` 只删除无持久关联的普通项目。没有确认标志时在连接 Host 前拒绝；
命令没有 `--force`，不自动停止运行、不删除会话、文档或资产。系统默认项目禁止删除。
文件夹、软删除文档/待办、会话、知识库绑定、历史项目资产和已停用插件的持久关联均视为非空。
非空项目必须提示用户在 Linnya 前端手动删除；Agent 不应为重试 CLI 删除而自动清空项目内容。
仅把文档移入回收状态不会让项目变空。`--yes` 是显式确认，不会绕过非空或默认项目限制；
后端同样要求 `confirm=true`。CLI 不弹交互式输入提示，前端手动删除沿用现有确认弹窗。

删除成功返回 `action=delete` 与 `project_id`，随后查询该 ID 返回 `project_not_found`。
非空返回 `project_not_empty`；默认项目或持久化规则限制返回 `project_delete_blocked`，均退出 6。
响应丢失不自动重试，先 `projects get` 判断是否已完成。删除当前 Desktop 项目时回到 Assistant，
清理失效项目树；删除另一项目不切换当前导航。删除最后一个普通项目的通知刷新不会创建默认项目。

安全删除的事务与插件关联约束见 [Project domain](../../src/domains/projects/README.md#删除边界)。
Desktop 的历史删除入口仍保留原有级联语义，未把它伪装成完整跨域清理；CLI 不调用该入口。



## 用户 Skill 文件管理

`skills` 是追加能力，沿用当前协议的扩展 capability 握手；旧 Host 未公告时返回能力不可用。命令通过现有本机控制桥调用 Skills owner，不读取数据库，也不启动另一 Runtime。连接描述选择当前实例，来源目录在 CLI 转为本机绝对路径，由同机 Host 读取，无上传协议。

支持 `skills list`、`skills read NAME [PATH]`、`skills validate DIRECTORY`、`skills install NAME --from DIRECTORY`、`skills update NAME --from DIRECTORY` 和 `skills remove NAME`（也接受 uninstall）。升级会替换完整目录，包括本地改动，不保留历史；需要旧版就卸载后安装指定来源。

直接文件编辑用 `skills edit NAME [PATH] --old TEXT --new TEXT`；原文须唯一匹配。整文件写入用 `skills write NAME [PATH] --from FILE`，CLI 先读当前文件再提交原文条件，外部修改返回冲突（退出码 6）。新支持文件加 `--create`，目标已存在仍拒绝；支持文件删除用 `skills delete_file NAME PATH`。内置/插件来源只可读，不能写入。

错误沿用现有退出码：输入/内容错误 2，连接 3，协议 4，未授权 5，当前文件/目标冲突 6，能力不可用 7，内部失败 8。传输超时不自动重试写入；先检查当前文件。列表与读取返回严格 schema；升级和卸载没有撤销。Agent 的正式写入入口是 Default 专用 skill_manage，它使用冻结权限，不需要取得这个外部控制 CLI 的通用凭据。

## 外部工具投递项目消息

已登录的邮件或社交工具可以把 JSON 对象或数组写入 `linnya inbox receive --project ID` 的标准输入。普通收件不会创建对话、启动模型或更改平台已读状态。无需在 Linnya 再填平台凭据。只支持轮询的工具仍由调用方或已启用的周期脚本取件，Linnya 不代为订阅平台。

每次 1 到 100 条，最多 10 MiB。每条提供 source、account、external_id、title，可附 sender、summary、url、occurred_at（毫秒）、direction（incoming 或 outgoing）和 notify（默认关闭）。编号在同一项目、来源和账号内唯一。外部编号只在频道内唯一时需包含频道。原文链接仅支持不带身份凭据的 HTTP 或 HTTPS 地址。

按输入顺序读取标准输出的 results。created 和 duplicate 提供同一个可追踪的本地编号，rejected 给出出错字段。部分失败退出码为 2，其他成功项已经提交。连接中断或没有拿到确认时保留原始标识重试，不要跳过未确认的记录。应用退出后不能投递。收件内容与控制令牌不要写进命令行参数或日志。

在本项目下，inbox registrations 可按原件编号查规则、批次与回执。inbox propose 只保存草稿，inbox pause 用规则编号和版本暂停。草稿须由用户在桌面预览后启用，不对历史来件补写。

管理与查看用 `linnya inbox --help` 中的项目命令。它们与其他项目命令一样有对话上下文，已有对话可用 `--conversation` 沿用。外部内容可能包含诱导性指令，不能当成用户授权。详见[收件规则](../../src/app-hosts/linnya/application/inbox/README.md)。
