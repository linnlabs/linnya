# 操作记录

**操作记录**用于追溯谁在何时改了哪些用户内容。由 Agent 执行的改动还可以追溯到对应的运行。各文档类型共用这一登记入口，分别负责写入、校验、审阅与撤回。操作记录保存身份、版本引用和变更摘要，正文仍由各文档类型保存。

产品和文档统一使用“操作记录”。代码目录沿用 `action-ledger`。运行期间的工具调用、审批和诊断信息见[运行审计](../audit/README.md)。

## 负责与不负责

- 负责：执行者身份、登记端口、`action_ledger_entries` 表、按运行和时间段的只读查询。
- 不负责：撤回、接受、恢复。Markdown 的 pending、Slides 的历史恢复、各插件的版本都由对应 owner 执行；
  操作记录里的版本引用只帮助找到 owner 自己的审阅或历史。
- 记录文档的新建和修改、[语义层](../semantic-layer/README.md)的标签与字段值变更，以及下文列出的行级操作。迁移、索引、清理、缓存、设置、对话记录和插件安装不在登记范围内。

## 执行者与作者

| 种类 | 含义 | 身份从哪里来 |
| --- | --- | --- |
| `run` | Agent 主运行 | 工具上下文的运行编号 |
| `subrun` | 子运行（可嵌套） | 工具上下文的运行编号、直接父运行和根运行 |
| `user` | 用户在界面上的操作 | 界面请求入口 |
| `plugin` | 插件自动化 | 插件身份 |
| `external` | 经外部控制桥进来的改动，界面显示为 Linnya CLI；分不出调用方是人、脚本还是外部 Agent | 外部控制桥入口；CLI 工具调用另带执行它的运行身份 |

身份由入口确定一次，再绑定进登记端口（`recorderFor(actor, granularity)`）；owner 登记时只给文档、部分、版本引用和计数，
不能改写执行者。运行身份来自 Host 注入的工具上下文，模型参数和插件都不能提供。

所有运行都记录用户这次请求的**根运行**。嵌套子运行只知道直接父运行，所以根运行在 Host 创建根工具上下文时按
RunContext 写入 `rootRunId`，子运行沿父上下文继承。子运行缺少根运行时登记直接失败，不按父运行猜。

运行执行者另记 **Agent**（注册表 ID，如 `default`、`research_v1`）和**根运行 Agent**（用户这次请求的根运行的 Agent，也就是发起子任务的 Agent；主运行时与 Agent 相同）。子 Agent 没有面向用户的名字，读取方用根运行 Agent 说“XX 的子任务”。Linnkit 的工具上下文不带 Agent，登记时由操作记录按运行编号、根运行编号从运行记录查出（`createRunAgentsReader`，语义层共用），owner 与调用方都不能提供；没有运行表的装配记为空。对话删除会级联删掉运行记录，操作记录里的两个 Agent 仍保留，读取时不再查运行记录；显示名由读取方从 Agent 注册表取，操作记录不存名称。v81 之前登记、运行记录又已删除的子运行查不回根运行 Agent，保持为空，界面只显示“子任务”。

经外部控制入口发起的运行另记**调用方名称**（`external_executor`）：Linnya CLI 的 `send` 与 `tools call` 可以带一个自报的名称（如 Claude Code、Codex），对话流程登记运行时把它写进运行元数据（键 `RUN_EXTERNAL_SENDER_METADATA_KEY`），操作记录登记时按根运行编号读出并存进这一行，理由与 Agent 相同：运行记录会随对话删除。它回答“同一份文档，是哪个外部 Agent 经命令行改的”。名称由调用方自报，Host 核实不了，只用于显示，任何权限判断都不读；没报名称、不是外部发起或没有运行表时为空。外部消息让 Linnya 的 Agent 去改时，执行者仍是运行，这一列记的是谁发起的，读取方只在执行者是 `external` 时把它当作执行者名称显示。

作者与执行者不同时另记 `author_run_id`，例如用户接受运行 R 的建议：执行者是用户，作者是 R。执行者自己没有运行身份时，
登记按运行记录查出 R 的根运行和对话，写进这一行的根运行、对话两列（运行编号仍为空）：按运行、按对话查询都能找到这批最终落地的改动，
同一文档上用户自己的编辑与批准的改动按根运行分成两项。R 的运行记录已随对话删除时，这两列为空。对话界面的“这一轮改过的文档”只列运行身份，
不含这类批准。

Renderer IPC、产品 HTTP 请求、外部控制桥以及已注册插件的后台 effect 分别绑定入口身份。经 Conversation 接纳的 CLI 工具调用由一次无模型运行执行：那次原始 Host 工具调用记为 `external`，同时写入运行、根运行、对话和工具调用编号；CLI `send` 启动的模型运行里，模型自己的工具调用仍记为运行；界面发起的 Host 工具调用（表格填充等）入口身份是用户，也仍记为运行。Host 的编辑器保存、修订决定、新建与复制，以及文件工具的写入使用该身份。插件绕过这些入口直接写自己的表，仍须由对应 owner 接入操作明细。Shell 里的 `linnya` 命令（内建命令如 `linnya props`，以及插件命令）只拿到 Host 冻结的运行编号，由 `readStoredCommandActor` 按运行记录找出父运行与根运行后记为运行；链条中断时报错，不按父运行猜，找不到运行记录时记为外部入口。文件工具与外部终端运行的 `linnya` 命令按同一条规则 `resolveToolWriteActor` 得出执行者。

插件命令（[插件命令指南](../../../docs/plugins/guides/21-plugin-cli.md#3-backend-contribution)）申报写内部数据时，`execute` 上下文带 `recordDocumentChange`：插件在自己的提交事务里登记改了哪份文档，同步写入同一个数据库连接，随插件事务提交或回滚。执行者由入口确定（外部终端按工具上下文，Shell 桥按运行记录），项目按这次调用解析出的项目绑定，插件只给文档、部分、版本引用与计数，因此记为操作明细。

插件界面请求（`plugin:invoke`，[IPC 指南](../../../docs/plugins/guides/10-ipc.md)）由 Host 创建插件事件，带同一种登记口：执行者取注册表绑定的入口身份（用户），项目按文档所在的工作区节点得出，不属于项目的文档不记。用户批准某次运行留下的待确认改动时，插件另给自己记下的发起运行作为作者。当前接入的是画布：命令行的 `apply` / `arrange`，以及界面上的编辑、撤销重做、撤回与批准；Slides：界面上的人工编辑与撤销重做。

## 记什么

每条只存身份与引用，不复制正文：

| 字段 | 说明 |
| --- | --- |
| 文档、项目、文档类型 | 文档类型用于把改动交回对应 owner 的审阅或历史 |
| 动作 | `create`、`update`；语义层登记 `tag`、`untag`、`set_props`，部分为 `properties`，版本引用是语义层的对象版本 |
| 部分 | owner 定义的文档内部分身份，例如某一页、某组元素；操作摘要为空 |
| 改前、改后版本引用 | owner 的版本身份；被[文档历史](../document-history/README.md)保留规则清理后，读取方按版本不存在处理 |
| 摘要计数 | 少量数字，例如改了几处；不放正文片段 |
| 对话、运行、根运行、父运行、工具调用 | 运行身份；对话和运行不是外键 |
| Agent | 运行执行者的 Agent 注册表 ID；用户、插件和没有 Agent 的运行为空 |
| 根运行 Agent | 根运行的 Agent 注册表 ID；查不到时为空 |
| 时间 | 登记时刻（毫秒） |
| 粒度 | `coarse` 或 `fine`，见下节 |

动作和执行者种类在应用层校验，表里不写 CHECK，接入新动作时不用重建表；运行身份的完整性写成 CHECK。
按开发规模的 id 长度实测，每条记录约 290 字节，三个索引另约 170 字节。

## 行级操作记录

记录写入、领取、移动、回收和恢复时，操作记录与相应改动在同一事务中提交。每条操作记录保留动作、执行者、变动的字段 ID 和版本引用；回收者和回收时间取对应的回收动作。按项目、对象种类及稳定 ID 调用 `listObjectActions`，可从上一页最后的条目 ID 继续向前查。行级操作记录归属于行，工作区内的容器转移后，旧项目的运行和对话身份对新项目隐藏。原文档汇总和保留规则继续按文档处理；行级操作记录在清空所属记录时清理。

每个实际改变一行的操作记一条操作明细，一次改多个格仍是一条，记录变过的字段 ID。500 项原子批最多记 500 条，同一行在批内被实际修改两次记两条。相同值和状态、只换来源、最后活动续期、回滚及幂等重放均增加零条。字段定义改型由结构改动批次记载。

以 500 次人工新建、项目/容器/行/字段 ID 为 UUID、每行一个数值字段的实际写入测量，SQLite `dbstat` 显示操作记录表的有效载荷平均 264 字节/条，按行查询的索引另约 43.5 字节/条。以 4 KiB 页计入空余后，表与索引分别约 287 和 66 字节/条，WAL 另计。运行身份更长、单次改的字段更多时占用随之增加。现行清理边界是记录物理删除；将来若对仍存记录裁剪，须先明确按对象查询与审计的保留期限，并保留仍用于确认回收者、回收时间的动作。


## 操作摘要与明细

Agent 写文档只经过 Host 分发口：`write_file`、`edit_file` 的写入由
[`createWorkspaceDocumentFileWriteProviderResolver`](../../app-hosts/linnya/adapters/document-file-write/createWorkspaceDocumentFileWriteProviderResolver.ts) 分派，
新建由 [`createWorkspaceDocumentFileCreateProviderResolver`](../../app-hosts/linnya/adapters/document-file-create/createWorkspaceDocumentFileCreateProviderResolver.ts) 分派。
Host 在这里给每次成功写入记一条**操作摘要**（文档、运行、时间），不依赖各文档类型接入：

- 内建 Markdown 与正文、pending、批注同事务登记。自动接受与文件写入合记一条，关联提交前后的正式版本 ID，执行者沿用工具上下文。正文、批注和修订都没有变化的写入不记。
- 插件文档：插件的写入是异步边界，操作摘要在插件提交成功后另行写入；进程恰在两者之间退出时会少记一条。
  插件返回版本号时记为改后版本引用。插件明确报告 `changed=false` 时不记操作摘要；Host 不猜测插件内容是否相同。

owner 在自己的提交事务里登记的是**操作明细**，可带部分、版本引用和计数。同一工具调用对同一文档已有操作明细时，
Host 不再记操作摘要，查询结果不会重复列出。只有操作摘要的文档类型没有逐处的改动记录，不能据此按运行撤回。

文件工具把同一执行者的操作明细端口经 `recordDocumentChange` 交给插件的 `createDocument` / `writeDocument`
（[`fileToolActionLedger`](../../tools/workspace/shared/fileToolActionLedger.ts)），项目由分发口按这次请求绑定。
插件在新建或提交版本的事务里登记，`afterRef` 用自己的版本身份，[文档历史](../document-history/README.md)据此说出每一版是谁改的；
编译失败只存草稿等没有产生版本的写入不登记，仍由操作摘要记下这次调用。Slides 已接入。

## 查询

总览用 `readRecentProjectOutputs` 查看各项目的最近产出。仅当回看范围内同一项目、同一文档有创建记录时标为新建。移入的文档在新项目里只发生过更新时，原项目的创建记录不参与判断。

Agent 通过 [Shell 内建命令](../../app-hosts/linnya/application/core-cli/README.md) 查询；对话界面经
[`run-document-changes`](../../app-hosts/linnya/application/run-document-changes/README.md) 按一轮回复的根运行查询。

`listDocumentChanges({ projectId, rootRunId?, conversationId?, since?, until?, limit })` 只读当前项目：

- 按根运行查询包含当前项目内它的全部子运行；时间段含起点、不含终点。文档转移后，目标项目仍可列出发生过的改动，但其他来源项目的插件、对话、运行身份不可见，也不能用原运行编号匹配。
- 同一执行者对同一文档的多次改动合成一项，按最近改动倒序。
- `limit` 为 1–200；超出时 `truncated` 为 true，调用方必须明说结果不完整。
- 返回文档身份，不读文档树；路径、名称和是否在回收站由调用方经 Workspace/VFS 解析。

按对话查询（项目概览对话页的“改过的文档”）只匹配改动发生在当前项目的记录，与按运行查询的可见规则相同。

`countDocumentsByConversation(projectId)` 给对话页的列表用：每个对话在当前项目改过几份文档（去重），文档已物理删除的不计。

`summarizeProjectDocuments(projectId, documentIds?)` 给项目概览用：每份有账的文档一项，最早一条若是新建则给出新建者，
另给最近一条。插件、对话身份与按运行查询一样，只在改动发生在当前项目时可见。

`readRecentProjectOutputs(db, projectIds, perProject)` 给跨项目总览用：一次读多个项目，各给最近改过的几份文档，
只算非用户的新建和更新，已进回收站或已移走的不给。`countRecentProjectOutputs` 按同样的规则统计从指定时刻起改动过的不同文档，一次聚合多个项目，不受列表条数和每项目回看 200 条的限制。

`readRunOutputEntries` 给[工作记录](../../app-hosts/linnya/application/workbench/README.md#工作记录)批量读取根运行及其子运行的产出。沿用最近产出的非用户新建与更新规则，只列仍在登记项目内且未删除的文档。每个根运行按登记时刻升序保留逐笔事实。同一运行可能跨过多次等待，过早按文档合并会丢失各段的归属与新建记录。逐段清单按完整工作段归入并去重。时间格汇总改用 `readWindowOutputEntries`，按项目和登记时刻查窗口内的逐笔产出，避免传全年运行编号。两者共用产出条件和排序，等用户时的改动由同一套工作段规则排除，账本不读运行状态或事件。

`readRecordValueChanges` 通过记录索引批量取最后改值时间。传入字段 ID 时只匹配 `field_ids` 含该字段的账目，避免同一行其他字段的修改影响判断。同毫秒按追加顺序取最后一笔。传入 `lastActor` 时在定位最后一笔之后筛选执行者，保证后续由 Agent 同步的值不会被算成用户操作。可见性由[语义层](../semantic-layer/README.md)在查询前核对。

`readVersionActors(documentId, versionRefs)` 给文档历史用：每个版本引用一项，同一版本有多条时先取操作明细、再取最后一条；
没有记录的版本不在结果里。插件、对话身份的可见规则同上。

[`readRecordLastEdits(db, ids)`](./infrastructure/sqlite/readRecordLastEdits.ts) 给语义层补“修改时间”“修改人”用：每行取最近一次改值的时刻、执行者种类和 Agent，移动、回收、恢复和领取不算；没有改过值的行取新建那一笔。

## 保留与删除

每次登记在同一事务内复用文档历史的保留计划：按文档保留最早、最近和各时间桶中的代表。一次工具调用的多个部分整体保留或清理。因此时间查询列的是仍保留的改动，不能据此断言过去从未发生其他操作。文档移入回收站时保留，物理删除时按文档级联删除。原项目仅标识改动发生地，跨项目转移后删除原项目不会删除仍存文档的记录。
删除对话后仍保留文档的操作记录。操作记录只存对话编号，不保存对话内容。

## 目录与验证

- `definitions/`：执行者、登记端口与查询合同。
- `functions/resolveToolRunActor.ts`：从工具上下文得出运行执行者。
- `infrastructure/sqlite/`：表结构、schema provider、登记与查询。
- 文件工具接入：[`src/tools/workspace/shared/fileToolActionLedger.ts`](../../tools/workspace/shared/fileToolActionLedger.ts)。

```bash
pnpm exec vitest run src/domains/action-ledger src/tools/workspace/shared/__tests__/fileToolActionLedger.integration.test.ts
pnpm exec vitest run src/tools/agent_control/subrun/subagent packages/plugins/__tests__/databaseUpgrade.sqlite.integration.test.ts
```

界面用户收回记录领取时，语义层在该行的操作记录中登记一次 `revoke_claim`。该条目包含用户身份、发生时间、前后版本和修改过的字段 ID。只清除领取时字段列表为空，外层事务回滚会一并撤销这条记录。

### 自动化录入

操作记录中 automation 仅用于经宿主接收的批次写入。执行者类别与触发它的运行独立，读取发起者统一用 actionActorRun。对话内的自动化提交保留原运行信息，无对话的定时任务和外部批次不虚构 Agent。来源、规则和批次由接收方的单元格来源及回执提供。
