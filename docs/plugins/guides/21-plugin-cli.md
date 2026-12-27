# 21 插件 CLI 与 Agent Shell 接入

## 1. 产品合同

插件 CLI 是插件领域能力，不是第九种 Agent 工具。Agent 只使用平台既有的 `shell` / `process`，由 Skill
提供 CLI 名称、参数、exit code 与产物读取方式。Host 不在 ToolContext、Commands schema 或 Renderer DTO
中增加插件字段。

```text
Agent
  -> shell({ command: "linnya slides ..." })
  -> process（仅当父 Shell 返回 handle）
  -> read_file（读取 conversation locator 产物）
```

严禁恢复 `plugin_command`、Hosted Command owner、插件专属 Agent 工具或按 plugin ID 写进通用 Shell
逻辑。`linnya <插件 ID> …` 是 Shell 能找到的 CLI 命令，不是工具名。插件 ID 就是命令名，不能与
[内建命令](../../../packages/schemas/src/linnya-commands.ts)同名。

## 2. 两种宿主 adapter

插件命令是 `linnya` 命令树的一部分，写法只有一种：`linnya <插件 ID> …`。对话里的 Agent 和 Linnya 外的终端用同一行，
终端另加 `--project ID`。Slides 的实际入口与使用方式见 [`presentationCli/README.md`](../../../packages/plugins/slides/src/backend/features/presentationCli/README.md)。

同一个插件 parser 和领域 orchestration 可以有两个明确分离的宿主 adapter：

| 入口 | 使用者 | 启动方式 | 数据与输出 |
| --- | --- | --- | --- |
| 对话 Shell | Linnya 里的 Agent | 父 Shell 启动极小 native client，再回到当前 App bridge | 继承父 Shell 权限；受管 conversation 输出 |
| 外部终端 | Linnya 外的 Agent 和脚本 | `linnya` CLI 把整行参数交给 Host，在一次无模型 Flow 运行里执行 | 取该运行冻结的权限；受管 conversation 输出；要读的本机文件由终端送来，先写到 `conversation:/inputs/`；声明 `hostInference` 的命令拒绝 |
| standalone `entry.command` | 人、开发脚本、CI | manifest command mode，可启动独立 Electron/Node host | 显式 DB/output；自己的只读 adapter |

前两个入口共用 Host 的同一份执行规则，插件的权限与行为不按调用方区分（外部终端只多带一个供显示的执行者名称），见 [Plugin CLI bridge](../../../src/app-hosts/linnya/application/plugin-cli-shell-bridge/README.md#共享执行规则)和[外部终端运行 linnya 命令](../../../src/app-hosts/linnya/application/linnya-command/README.md)。插件报告产物时把 `conversation:/` 定位符作为 JSON 报告里完整的字符串值，外部终端只据此给出本机路径。

App 内与 standalone 两类 adapter 共享 argv parser、领域命令类型、exit code 和核心 orchestration；数据库/coordinator/worker 装配与默认
输出策略属于各自 adapter。不要让 Agent 直接执行 `entry.command`，也不要让 standalone CLI 依赖当前 App
的一次性 bridge token。

standalone 若只提供查询、诊断或导出，应建立与命令相称的只读 projection/runtime，不得为了复用少数方法
装配包含 mutation、codegen、compiler、workspace service 的完整 coordinator。复用边界应落在渲染模型构造、
inspection、quality、截图等窄领域能力；数据库 projection 仍须沿用正式持久化 codec 和一致性校验，不能另写
一套宽松解析。某项作者能力只影响编辑元数据时，应显式关闭该能力，而不是启动整条作者工具链补数据。

## 3. Backend contribution

只有宿主编译期认定的官方插件可以贡献 `pluginCli`：

- `prepare({ argv, invocationId, conversationRoot })` 只解析参数、形成 completed 结果或返回 access plan；
- prepare 阶段不得访问数据库、coordinator、worker、文件或网络；外部终端在建立对话之前也会调用它，核对参数；
- 命令要读的文本文件写进 plan 的 `inputFiles: [{option, path}]`，`path` 与 argv 里的写法一致。Host 据此请外部终端
  送来内容、换掉路径再重新 prepare；漏报的文件从外部终端运行时读不到；
- `execute({ hostContext, signal })` 只在 Host 权限门禁通过后运行；
- 插件必须用窄类型守卫读取 `hostContext: unknown`，不能用断言绕开边界；
- `execute` 上下文的 `externalSender` 只在外部终端入口出现：入口与调用方自报名称，供插件在自己的改动记录里
  标出执行者；Shell 里的 Linnya Agent 调用时没有它。它是显示标签，插件不得据此放宽或收紧任何能力；
- 申报 `internalDataAccess: write` 的命令，`execute` 上下文另有 `recordDocumentChange`：改了用户文档时在自己的
  提交事务里调用，写入 Host 的[操作记录](../../../src/domains/action-ledger/README.md)，项目概览与按运行查改动
  据此说出是谁改的（界面请求入口给的是同一种登记口，见 [10 IPC](./10-ipc.md)）。只给文档 ID、文档类型、`create` / `update` 与可选的部分、版本引用、计数；执行者和项目由 Host
  按入口绑定，插件不能自报。它同步写入 `hostContext` 给的同一个数据库连接，随插件事务提交或回滚；只在确有改动时调用，
  重试命中旧回执、试运行都不登记。未接入操作记录的宿主（standalone 等）不提供；
- result 只包含有界 `exitCode/stdout/stderr`，业务错误仍使用插件自己的稳定 code。

v1 access plan：

| 能力 | 合法值 |
| --- | --- |
| internal data | `none | required | write` |
| conversation files | `none | read | write` |
| external files | `denied` |
| network | `denied` |
| GUI control | `denied` |
| local IPC control | `denied` |
| Host inference | 可选固定操作 `embed / text / ocr-profile / ocr` |

若未来确有新能力，先修改公共合同、威胁模型和端到端测试；不能在某个插件里加可选字段或 fallback。

帮助与错误由插件自己写：

- 参数里有 `--help`（写在哪一级后面都算，用 `asksForLinnyaCommandHelp` 判断）时只讲问到的那条命令，退出码 0；
- 写错时退出码 2，说明里带上正确写法，不倒出整份帮助；只有用户能在界面做的操作用 77；其余业务失败用别的非 0 码。

读取会话文件的命令显式声明 `read`，在 execute 使用 `stageConversationFile`，相对路径和 `conversation:/...` 都可以。
Host 沿 Conversation admission 与正式文件检查复制到受管暂存区（50 MiB 上限），不给插件原件路径。
任务正式接纳副本后调用 `acceptFile()` 转移清理责任；业务拒绝或取消前未接纳的副本由 Host 删除。
metadata 查询声明 `none`，不会获得该文件能力。`write` 保留原有父 Shell 写权限要求。

官方插件的 CLI 运行若需模型，显式声明 `hostInference` 并请求内部资料写入权限。任意网络仍为 denied。
该能力只在本次 CLI 执行内有效，不是通用的文字生成入口，其他场景先按 [12 AI 交互](./12-ai-interaction.md#先选择入口)选择。
Host 只在父 Shell 权限通过后交付本次执行的推理 port 和已冻结的四用途模型 ID，不交付端点或密钥。
未声明的调用在出网前拒绝，父执行取消后等待真实模型请求收口。派生 Worker job 必须通过
`addJob(id, data, execution)` 携带同一主线程能力与 signal；不能改用常驻全能力 port 或把能力写入 payload。

## 4. Launcher 与 native client

App 启动后把一个极小原生 client 放进受管目录，文件名 `linnya`（Windows 为 `linnya.exe`），并把目录放到冻结
Shell PATH 的最前面。所有命令都经过它，因此无需 wrapper script，也不会发生第二次 Shell argv 解析；启停插件
不用重装，第一个词归哪个插件由 Host 判断。

client 只能：

1. 读取父 Shell 注入的内部 endpoint/token；
2. 保留 argv 项边界，把整行参数放进 versioned request；
3. 将 bridge output frame 写回真实 stdout/stderr；
4. 以插件 exit code 退出。

client 禁止读取 DB、插件 manifest、用户配置或 Renderer token，禁止解析插件子命令，禁止启动 Electron。
transport/协议失败使用独立错误 `plugin.cli.bridge_transport_failure` 和 exit code 70，不能伪造领域错误。

安装时只删除受管目录里旧版本留下的 `linnya-<插件>` 文件和它们的清单，不得递归删除目录或触碰其他文件。

## 5. Execution-scoped bridge

bridge 是当前 App Host 中的 application use case，不属于 Commands domain，也不是进程 owner：

```text
Shell authorization/reservation/start
  -> token becomes active
  -> native client invokes loopback bridge
  -> registry lease
  -> plugin prepare
  -> access-plan gate
  -> plugin execute
  -> stdout/stderr/exit frames
  -> parent Shell observes normal process terminal
```

强制不变式：

- endpoint 只绑定 `127.0.0.1` 随机端口，使用独立 header/token；
- 每个父 Shell execution 一个高熵 token，prepared start 前与 terminal 后都无效；
- endpoint/token 属于 runner-only internal environment，Host 不把它写入 launch snapshot、Renderer、审计或
  普通 Agent 结果；模型主动执行 `env` 仍可能在本次 Shell 输出中看见它，但 token 不能跨 execution 使用；
- bridge invocation 是父 execution 的受管子活动，不调用 `reserve`、authorization 或 approval；
- bridge 不创建 process handle、output writer、ToolOutputStore、audit 或 terminal；
- 父 execution stop/terminal 先撤销 token并 abort invocation，再等待 activity/lease 释放；
- 撤下正在服务的 CLI 时，宿主先拒绝新 invocation、abort 并等待旧 lease，再卸载 worker/runtime effect。卸载按此顺序收口后才删除插件目录和 ownedTables。已安装后端的远程升级可以只切换下次启动的制品，待重启期间新调用仍进入当前服务版本，见[远程安装和更新](14-lifecycle.md#远程安装和更新)。

## 6. 权限与地址空间

对话里的命令完整继承父 Shell 的权限事实。需要写 conversation 文件时，Skill 必须给 Shell 设置
`requires_write_access: true`；`read_only` 未经批准时，bridge 在插件接触 DB/worker 前拒绝执行。内部数据
访问也必须继承父 snapshot 的 `internal_data_access`。修改内部资料或关系的命令声明
`internalDataAccess: write`，同样需要 Shell 的写入权限；不能假称写 conversation 文件来保护数据库写入。
`required` 保留为读取内部数据，旧命令合同不变。

插件生成的普通文件放在 Host 提供的 conversation root 下，stdout 返回 `conversation:/...` locator；Agent
再用 `read_file` 读取。bridge 不把物理 root、DB path、token 或二进制内容写进 stdout。Workspace VFS 与
conversation 物理目录仍不自动同步。

standalone CLI 使用普通 OS `--output` 和 `file:` locator；它的权限与进程生命周期不由 Agent bridge 代管。

## 7. Skill 与 AgentDefinition

Skill 是 CLI 用户手册，不授予权限、不注册工具。它至少说明：

- 命令怎么写：`linnya <插件 ID> …`，有哪些子命令，每条的写法用 `--help` 查；
- 哪些操作需要 `requires_write_access`；
- Shell `completed` 不等于成功，必须检查 `data.terminal.process_exit`；
- 长任务如何用 `process`；
- stdout report、locator 和 `read_file` 的消费顺序；
- 哪些参数只属于 standalone adapter，App 内的命令必须拒绝。

需要插件 CLI 的 AgentDefinition 只需包含 `shell`，长任务再包含 `process`；不得添加插件专属工具名。

## 8. 代码归属

| 内容 | 位置 |
| --- | --- |
| `pluginCli` 公共合同 | `packages/plugin-host-contract/backend/pluginCli.ts` |
| 插件 parser/领域 orchestration | 插件自己的 `features/<domainCli>/` |
| bridge use case | `src/app-hosts/linnya/application/plugin-cli-shell-bridge/` |
| 外部终端入口 | `src/app-hosts/linnya/application/linnya-command/` |
| launcher adapter | `src/app-hosts/linnya/adapters/commands/linnya-shell-command/` |
| native client | `src/infra/adapters/command-runtime/plugin-cli-client/native/` |
| production composition | `src/electron-main/commands/production-runtime/` 与 routes composition root |
| standalone command mode | Electron plugin loader / manifest `entry.command` |

standalone 制品必须有依赖图门禁，而不只检查压缩包总大小。重型插件应为 command entry 记录 raw byte budget，
并拒绝与该命令职责无关的依赖类别，例如编译器、mutation 引擎、完整 workspace 门面和其他插件源码；构建
metafile 只用于验证，不应随 artifact 发布。预算变化必须先解释真实业务增量并更新对应 smoke/文档。

Commands domain 只拥有父 Shell/process 合同；不得新增 plugin CLI feature。插件 domain 不得反向 import Host
bridge、Electron composition root 或 Commands 内部实现。

## 9. 验收清单

1. Default/专用 Agent 工具集中没有 `plugin_command`，需要 CLI 的 Agent 保留 `shell`；
2. native client 保留 argv 边界、stdout/stderr 和 0–255 exit code；
3. native client 的进程树不出现第二个 Electron；
4. token start 前、terminal 后和其他 execution 中均不可用；
5. read-only 写入和 internal-data denial 在插件接触 DB/worker 前失败；
6. Shell cancel、hard timeout、Agent run stop、conversation deletion、App end 都会 abort 并等待 invocation；
7. 插件 draining 等待 invocation 后再卸载 worker；
8. launcher 安装保留未知用户文件，只清除旧版本留下的 `linnya-<插件>`；
9. App 内的 render report 产出 `conversation:` locator，standalone CLI report 产出 `file:` locator；
10. macOS arm64 与 Windows x64 packaged artifact 含正确 native client，签名/架构/路径可验证；
11. 静态守卫阻止 Agent 工具、ToolContext、Hosted owner 和旧 contribution 命名复活。
12. standalone 只读命令未装配完整 mutation coordinator，构建图与 raw byte budget 均有自动门禁。
