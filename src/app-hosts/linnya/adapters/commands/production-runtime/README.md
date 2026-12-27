# Commands Production Runtime

### 无对话命令

生产组合根向定时任务提供独立的单次命令端口。脚本文件夹只由 `createProjectScriptFolders` 决定：项目登记的本地文件夹，或应用数据目录里为未登记项目保留的位置；登记的文件夹失效时不改用其他目录。运行时的临时文件总写在应用数据目录的保留位置，登记的文件夹里只有脚本自己写的东西。保存任务时的核对、到点运行、目录监听资格检查（`checkWatchEligibility`），以及对话 Shell 在标准权限下的可写范围都从这里取；位置解析与固定风险判断集中于 `functions/scheduledCommandLocation.ts`，不在监听侧复制规则。启动程序接受随包 Node 或指定的绝对路径。参数逐项传递。权限沿用任务档位、固定风险规则和平台文件边界，批准仅交付给当前等待的运行。宿主使用与 Shell 相同的平台进程树底座，取消和超时要等到树停止，进程退出信息不代表外部接收方已写入。

本目录是 Commands 的 App Host 唯一组合根。它拥有唯一 command execution owner、Shell/process runtime、
output artifact、审批/卡片持久化和 App end 收口顺序，但不依赖 Electron、Renderer page 或具体进程载体。
Shell/环境冻结、Plugin CLI client 路径与已验证的产品容量/超时策略也属于这里，不再以 `Electron*`
命名或由不同宿主各复制一份。并行上限随本机内存变化：宿主只把物理内存大小交给
`resolveLinnyaCommandConstructionPolicy`，不能自己另定上限。

Electron Main 当前只在外层注入审批/卡片 presentation host 和 Utility runner adapter；headless App Server
使用现有 `createNodeCommandRunnerProcessPort` 注入一次性 packaged Node runner。两者不能同时成为 production owner，也不能创建
第二套 approval、handle、ToolOutputStore、audit 或 terminal。

依赖方向：

```text
Electron Desktop Host / Headless App Server
  -> CommandApprovalHostPort / CommandExecutionPresentationHostPort
  -> CommandRunnerProcessPort
  -> createCommandProductionScope()
  -> Commands domain + App Host adapters
```

迁移或新增 adapter 时必须复用这里的 composition；不得复制组合代码。测试应穿过真实 Shell/process 生命周期，
覆盖审批、长短命令、PTY、取消、终态、对话删除与 App end。

Shell 版本通过异步子进程探测，在 scope 创建完成前冻结真实结果；不得同步阻塞 App Server 的启动协议或 RPC。
Windows 探测保留 10 秒上限，覆盖冷启动和 x64 模拟环境中的 CPU 争用；macOS zsh 保持 3 秒。
PowerShell 7 不可用时仍使用系统 5.1；两者都失败则终止组合，不能伪造版本或跳过进程安全合同。
失败日志只记录探测种类、耗时、预算与退出原因，不记录环境变量、原始输出或宿主路径。
