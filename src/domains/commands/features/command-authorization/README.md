# Command Authorization

## 可见凭据路径风险提示

Host 识别命令文本中直接引用的凭据文件及其目录，或按当前 cwd 解析出的静态路径参数，
把 `references_sensitive_path` 冻结到 proposal。1/2 档显示 `sensitive_path_access` 审批理由；
完全访问不弹窗。此规则不扫描脚本文件、模拟运行或依赖操作系统读取隔离，不能保证凭据保密。

允许本次不保存规则；保存规则使用 `sensitive-path-command-exact-v1`，仅在同一对话、同一
Shell 语义、相同 cwd 下精确匹配完整命令。修改命令、追加参数或更换 cwd 必须重新判断，
也不能复用普通写入批准。只读命令获批后仍保持只读，写入按现有权限提升和固定风险规则审批。
正式插件的 `internal_data_access` 开关继续只管理插件数据 API，与磁盘文件读取不同。

## 1. 功能边界

这个 feature 在命令真正创建进程之前，回答一个问题：**这次 proposal 是否可以启动，还是必须先让用户审批**。它只处理授权事实和匹配规则，不负责展示弹窗、不负责写权限设置文件，也不负责启动进程。

Shell 是文本协议，不能靠一个“看起来像只读”的字符串判断安全。因此这里采用两层判断：权限档位先决定大方向，固定风险规则再决定标准档是否需要审批。它是风险提示和权限门，不是完整的 Shell 解释器，也不是操作系统级文件沙箱。

## 2. 代码树

```text
command-authorization/
├── definitions/
│   ├── commandAuthorizationDecision.ts   # allow / approval_required / reject
│   ├── commandProposalAuthorization.ts   # proposal 与审批事实的公开合同
│   ├── commandRiskRule.ts                # 风险规则接口、匹配结果
│   └── simpleCommand.ts                  # 可安全记忆的简单命令结构
├── functions/
│   ├── evaluateCommandAuthorization.ts   # 权限档位总判断
│   ├── detectObviousShellWrite.ts        # read_only 写入门
│   ├── matchFixedRiskRule.ts             # 固定风险库匹配
│   ├── scanZshSimpleCommand.ts           # macOS 简单命令扫描
│   ├── scanPowerShellSimpleCommand.ts    # Windows 简单命令扫描
│   ├── deriveSimpleCommandCandidate.ts   # 生成可记忆前缀
│   ├── matchConversationCommandApproval.ts
│   └── rules/{macos,windows}.ts          # posixFileDeletion.ts：两个平台共用的 rm / find -delete 判断
└── orchestration/authorizeCommandProposal.ts
```

`functions/` 必须保持纯计算：输入是已冻结的 proposal、permission snapshot 和平台语义，输出是决定或匹配事实。文件读取、IPC、审批持久化和 owner 操作只能由上层 orchestration 调用。

## 3. 权限档位和决策顺序

| 档位 | 直接允许 | 需要用户动作 |
| --- | --- | --- |
| `read_only` | 明确判断为只读的命令 | 写入、创建、删除、移动、覆盖、上传等超出只读范围的命令 |
| `standard` | 未命中固定风险规则的命令 | 固定规则识别出的删除、覆盖移动、外部上传、下载后执行、系统或磁盘影响 |
| `full_access` | 不触发审批的命令 | 不弹审批；仍受固定 `gui_control = denied` 和随 run 结束的生命周期边界约束 |

实际顺序固定为：

1. 校验 `ShellCommandProposalV1`，包括命令长度、NUL、cwd 和交互模式。
2. 根据当前 run 的 `CommandPermissionSnapshotV1` 确定基础档位；不能重新读取设置文件。
3. `read_only` 先调用 `detectObviousShellWrite`。无法证明只读就走审批，不得因为“没匹配到写入词”而放行。
4. `standard` 调用平台对应的固定风险规则。命中一条或多条都只生成一个审批请求，原因列表保留全部 rule id。
5. `full_access` 不再请求命令审批，但不能提升固定 capability；GUI 和脱离 run 生命周期的执行仍必须在进入平台启动前拒绝。
6. 只有简单命令能生成对话级记忆候选；复杂脚本、管道拼接、嵌入脚本和无法完整扫描的文本只能 `allow_once`。

### 本会话目录内的普通文件删除

`macos.delete.rm` 对一种能从文本与已核对 cwd 证明安全的删除不再要求审批：Agent 删除本会话工作目录里自己的过程文件（如先删后重新下载的 CSV），否则无人值守时会卡在审批上。必须同时满足：

- 只有裸 `rm`（无 `sudo`/`xargs`/`env` 等 wrapper），选项只有 `-f`、`-v` 或 `--`；不带 `-r`/`-R`/`-d` 时 `rm` 删不了目录，遇到符号链接只删链接本身；
- 目标全是字面相对路径：不以 `/`、`~`、`-` 开头，不以 `/` 结尾，不含 `..`、变量、引号转义或 zsh 限定符等特殊字符（允许普通文字、数字、`._@+=,-` 和通配 `*` `?`）；
- 整条命令没有 `cd`/`pushd`/`popd`，也没有命令替换或 `bash -c`、`eval` 等嵌套脚本；
- 命令 cwd 的真实路径位于本会话工作目录根之内（调用方传入 `conversationRoot`，两侧都是工作目录准入时解析出的 canonical 路径）。

任何一条不满足仍按删除审批。`rm` 段后紧跟未加引号的命令替换（`rm $(…)`、`` rm `…` ``）视为有删除目标，同样审批。这是放宽而非收紧，已记住的对话批准含义不变，因此不提升 matcher revision。

### 本会话目录内的改名与移动

`macos.move-overwrite-rename.move` 与上面的删除同口径豁免（Agent 下载后改名、整理自己的过程文件）：同一组前提由 `conversationLocalOperands` 一处判断，`mv` 的选项只允许 `-f`、`-n`、`-v` 或 `--`，源和目标（至少两个操作数）全部满足字面相对路径限制。

- 目标已存在时会被覆盖。被覆盖的只能是本会话目录内的字面路径，正是删除豁免本来就能删的范围，不放宽风险；
- 源或目标末段是符号链接时，`mv` 改名的是链接本身；中间目录或目标目录是指向外部的符号链接时纯文本判断看不出来，这一点与删除豁免相同，由 macOS 标准档的文件写入沙箱限制。项目的本地文件夹在标准档可写，沙箱不拦：经链接删改它里面的文件和写在脚本里的删除一样，规则认不出来，不会先问；
- Windows 的 `Move-Item`、`move`、`Rename-Item`、`ren` 等不做这条豁免：Windows 标准档没有写入边界，Windows 的删除也没有对应豁免。

`mv` 段由 `xargs` 补参数，或后面紧跟未加引号的命令替换（`mv $(…) out`）时，源不在本段参数里，与删除规则一样视为有操作数并要求审批（两个平台共用 `takesOperandsBeyondTokens`）。改名豁免是放宽，补上的 `xargs`/命令替换判断只新增命中，可记忆的简单命令不含这两种写法，因此不提升 matcher revision。

### zsh 语法覆盖

macOS 扫描器（`scanCommandRiskLexemes`）额外认识下面几种写法，PowerShell 与 cmd 不受影响：

- **heredoc**：`<<` / `<<-` 之后的正文读到与分隔符完全相同的一行为止（`<<-` 先去行首制表符），没有结束行时延续到命令末尾。正文不再当作本行的延续去切分，否则正文里的撇号会被当成引号，吞掉结束行之后的真实命令。正文单独重新扫描后接在本行命令之后，因为它可能被 Shell 执行（`bash <<EOF`、`cat <<EOF | sh` 等）。分隔符不带引号时，Shell 会先执行正文里的 `$(…)` 和反引号，这时另按“引号是普通文字”的方式从正文里找命令替换。`$((…))` / `((…))` 里的 `<<` 是移位，不是 heredoc。
- **保留字**：`if`、`then`、`else`、`elif`、`while`、`until`、`do`、`!` 后面的命令照常参与规则判断。保留字记作 wrapper，因此“本会话目录内的普通文件删除”这类只认裸命令的豁免对它们不成立；它们不计入已知 wrapper 的深度上限。
- **从标准输入读脚本的 Shell**：`bash <<< '…'` 的单词、`echo …` / `printf …` 管道给没有 `-c` 也没有脚本文件参数（或带 `-s`）的 `sh`/`bash`/`zsh` 时的字面参数，都按嵌套脚本展开。其他来源（`cat script.sh | bash`、程序输出）内容无法静态得知，保持原判断，不改成扫描失败——扫描失败会直接拒绝命令。
- **行尾管道**：行尾的 `|` 接下一行的命令，`curl … |` 换行 `sh` 与写在同一行等价。

这些改动只会让原来漏判的命令新增命中，不改变已有命中，也不改变可记忆的简单命令（简单命令本来就不能含 `<`、换行或 `;`），已记住的对话批准含义不变，因此不提升 matcher revision。

**作为数据的 heredoc 正文不再当命令扫描。** 同时满足以下条件时跳过正文，`python3 - <<'EOF'` 里的 `t.find('shutdown')`、写进说明文件的 “rm the old file” 不再触发审批，只读档也不再把正文里的 `a > b` 当成写入：

- 分隔符是整个加引号的普通单词（`'EOF'` 或 `"EOF"`），正文不做任何展开；
- `<<` 不在命令替换、子 Shell、花括号或进程替换里，行尾也没有等下一行命令的 `|`；
- 正文流向的命令——从带 `<<` 的命令往前沿管道到这条管道的起点，往后到行尾——去掉 wrapper 后都在封闭列表里：`python`/`python3`（含 `python3.N`）、`node`、`ruby`、`perl`、`cat`、`tee`、`jq`、`wc`、`grep`。`;`、`&&` 之前的命令拿不到正文，不参与判断。
- 整条命令里没有出现过 `for`/`while`/`until`/`if`/`case`/`select`/`repeat`/`then`/`do`/`else`/`elif` 等复合命令关键字、函数定义（`name()`、`function`）、`alias`/`hash`/`enable`/`disable`/`autoload`、`exec`/`coproc` 或进程替换：循环与条件体的输出可能在 `done | bash` 处才交给 Shell，函数和别名能把 `cat` 换成别的程序，exec 与进程替换会改接文件描述符。

不满足任何一条都照旧扫描正文：交给 `bash`/`sh`、`ssh`、`at`、`docker exec`、`sudo -s`、`source /dev/stdin`，管道或进程替换给 Shell，嵌在 `$(…)` 里（输出可能被执行），分隔符不带引号，都仍按命令审批。已知代价：先用 heredoc 写出 `.sh` 再在下一行 `bash x.sh` 执行时，脚本内容不再被扫描，与“不扫描脚本文件”的既有边界一致；`git commit -m "$(cat <<'EOF' …)"` 这类嵌在替换里的提交说明仍会扫描，说明文字里的命令词可能触发审批。这是放宽；能放宽的命令都含 `<<` 和换行，不能成为可记忆的简单命令，敏感路径精确匹配也只复用用户批准过的同一文本，因此不提升 matcher revision。

### Windows 上的 POSIX Shell 内联脚本

Windows 标准档没有文件写入边界（Job Object 只管进程树），装了 Git Bash、MSYS 或 WSL 时，经它们执行的删除如果不审批就会直接生效。因此 Windows 扫描器除 PowerShell 与 cmd 外，还把下面几种写法里的脚本按 POSIX 语法（与 macOS 共用 zsh 扫描）展开：

- `bash` / `sh` / `zsh`（含 `.exe` 与 `& "C:\…\Git\bin\bash.exe"` 这类完整路径）带 `-c`、`-lc` 等组合选项时的脚本参数；
- `wsl [选项] 命令…`：跳过 `-d`、`-u`、`--cd`、`--shell-type`、`--`、`--exec` 等选项后的其余参数。不带 `--exec` 时 wsl 把参数拼回一行交给 Linux 默认 Shell，所以按 Windows 传参规则拼回（含空白的参数加双引号）再扫描，`wsl ls '&&' rm -rf x` 里的 `&&` 才会生效；`--install`、`--list` 等管理选项不运行 Linux 命令；
- PowerShell 的 `echo` / `Write-Output` 字面参数管道给从标准输入读脚本的 `bash`/`sh`/`zsh`。

展开出的段带 POSIX 语义：`env`、`sudo`、`xargs` 等 wrapper 与 `if`/`then` 等保留字按 POSIX 识别，单引号里的 `''` 是两段相连的引号而不是 PowerShell 的撇号。命中的规则：

| 规则 id | 判断 |
| --- | --- |
| `windows.delete.posix-rm` | 与 macOS `macos.delete.rm` 同一判断（`rm`/`rmdir`/`unlink` 带目标），只作用于 POSIX 段 |
| `windows.delete.posix-find-delete` | 与 macOS `macos.delete.find-delete` 同一判断，只作用于 POSIX 段 |

管理选项里 `wsl --unregister <发行版>`（含旧工具 `wslconfig /unregister`、`/u`）会连同虚拟磁盘删掉整个发行版，归入 `windows.system-or-disk-impact.disk`，只认第一个参数；`--list`、`--terminate`、`--shutdown` 不命中。

`git clean -f`、`mv`、`cp -f`、`git push`、`scp` 本来就不区分 Shell，展开后由已有 Windows 规则命中；POSIX 段里的 `curl` 不是 PowerShell 5.1 的 Invoke-WebRequest 别名，按真正的 curl 判断上传；下载后交给 `bash`/`sh`/`zsh` 执行也算下载执行。

仍不覆盖：`node -e`、Python 脚本、PowerShell 的 .NET 删除调用、脚本文件内容等规则本来不扫的写法，这属于 Windows 缺写入边界的问题，不靠继续扩规则解决。

这些改动只新增命中，不改变已有命中。会新命中的写法都带 `-c`、`wsl` 或管道，本来就不能成为可记忆的简单命令（`bash -c` 只能本次允许，`wsl` 属于执行 wrapper），已记住的对话批准含义不变，因此不提升 matcher revision。

## 4. 关键数据

### 4.1 `CommandPermissionSnapshotV1`

```text
protocol_version
kind = command_permission_snapshot
identity = { conversation_id, agent_run_id, tool_call_id, execution_id }
base_level = read_only | standard | full_access
effective_level = read_only | standard | full_access
grant_source = global_setting | conversation_setting | allow_once | conversation_approval
internal_data_access = allowed | denied
```

Schema 对提升有结构性限制：`global_setting` 与 `conversation_setting` 固定运行选中的档位；普通审批最多授予 `standard`，内部读取批准可以保持 `read_only`。任何审批都不能变成 `full_access`。

### 4.2 审批原因

`CommandApprovalReason` 包含：

- `permission_elevation`：从 `read_only` 临时提升到 `standard`。
- `fixed_risk_rule`：携带 `rule_id` 和风险类别。

风险类别目前是 `delete`、`move_overwrite_rename`、`external_upload`、`download_and_execute`、`system_or_disk_impact`。规则 id 是审计和测试的稳定标识，修改规则语义时必须增加 matcher revision 或明确迁移策略。

### 4.3 对话级记忆

只有 `deriveSimpleCommandCandidate` 能生成候选。候选包含 token 前缀和：

```text
platform
shell_semantics_id
matcher_revision
```

匹配时必须先比较 conversation scope，再比较上述上下文，最后比较 token 前缀。不能只用原始字符串，也不能把一条复杂脚本记忆成“以后都允许”。批准持久化成功后才可写入 `conversation_approval` 事实；失败时退化为本次允许或保持拒绝，不能静默放开。

## 5. 平台规则

macOS 使用 zsh 语义扫描，Windows 使用 PowerShell 简单命令扫描；Windows 上 bash/sh/zsh/wsl 内联的 POSIX 脚本按 zsh 语义展开（见上文）。两边共享风险类别和审批合同，但不共享词法细节。PowerShell 5.1 与 7 的语义 id 必须不同，避免同一前缀在不同解释器下复用错误授权。

规则是“小而明确”的固定库，不追求穷举所有恶意脚本。规则新增必须同时提供：真实命令样本、预期命中/不命中、误判说明、平台范围和回归测试。规则不得读文件、访问网络或调用外部解析器。

## 6. 失败和安全要求

- proposal 不合法：`invalid_input`，零 spawn。
- cwd 或权限快照不可用：`permission_unavailable`，零 spawn。
- 需要审批但页面不可用：保持 pending 或由上层取消，不能自动允许。
- 规则扫描无法可靠完成：按需要审批处理，不得按低风险放行。
- 记忆上下文不匹配：只允许本次，不能复用旧批准。
- `internal_data_access = denied` 时，正式插件 CLI bridge 在执行需要内部数据的 access plan 前拒绝；这个开关独立于三档权限与单次原始存储访问批准。任意解释器的读取由平台文件边界落实，不能把 bridge 的拒绝合同当作平台隔离证明。
- `local_ipc_control = denied` 当前只是固定配置值，不构成对任意本机 HTTP/IPC 访问的执行隔离；Shell 仍可访问 localhost。本机 Conversation Control CLI 信任同一 OS 用户，连接文件的 `0700/0600` 不能区分该用户启动的 CLI 与受管 Agent 进程，不能据此承诺阻止 Agent 取得本机控制凭据。具体鉴权与限制见 [Conversation Control Bridge](../../../../app-hosts/linnya/adapters/conversation-control-bridge/README.md)。
- `gui_control = denied` 不是一条可审批风险规则。直接或经解释器、自定义二进制启动 GUI 都必须由平台执行边界拒绝；当前跨解释器 enforcement 与正式 fixture 是 Command 上线门禁。

审计中只记录稳定摘要、规则 id、决定和来源，不记录完整环境、PID、保护输入正文或完整输出。

## 7. 开发规范

1. 先更新 schema 和 `definitions`，再写规则函数；不要在 UI 或 shell runtime 里复制判断。
2. 新规则必须有独立 id，不能复用模糊的“危险命令”总规则。
3. 任何会改变“是否可记忆”的修改，都要检查跨平台语义和旧批准事实的兼容性。
4. 禁止添加“匹配失败就放行”的 fallback。无法确认只读时，选择审批或拒绝。
5. 注释解释为什么不能扩大记忆范围、为什么要绑定 matcher revision，不重复描述代码语句。

## 8. 端到端测试门禁

- `fixedRiskAuthorization.integration.test.ts`：五类风险和跨平台语料；heredoc、保留字、here-string、管道给 Shell 与行尾管道的 zsh 语法覆盖；Windows 上 bash/sh/zsh/wsl 内联脚本的删除、相似但安全的样本与“不提供对话记忆”。
- `simpleCommandApprovalMatcher.integration.test.ts`：简单命令候选、前缀边界、上下文不匹配。
- `commandApprovalContract.integration.test.ts`：Zod 结构性限制和审批选择。
- Shell runtime integration：确认授权失败时没有 child、owner 或输出文件。
- 每次新增规则要同时覆盖：命中、相似但安全、不完整脚本、NUL/超长输入、Windows 普通用户运行。
- GUI denial 需要穿过真实 production runner 的 macOS/Windows E2E；纯规则测试或 schema 中存在 `denied` 字段不能证明执行边界成立。

## 9. 相关文档

- 全局合同：[命令执行总览](../../README.md)
- 权限设置：[permission-settings](../permission-settings/README.md)
- 审批 owner：[App Host approval host](../../../../app-hosts/linnya/adapters/commands/approval-host/README.md)
- 输出和审计：[command output](../../../../app-hosts/linnya/adapters/commands/output/README.md)、[audit](../../../audit/features/command-execution-audit/README.md)

`linnya schedules create|update|resume|run-now` 命中持久自动化固定风险规则。查看、`folder` 和 `pause` 不在内：它们不会让任何东西开始运行。标准档只提供本次允许和拒绝。完全访问沿用既有直接授权规则；定时任务档位和来源由 Core CLI 在执行前验证。
