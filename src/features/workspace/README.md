# 项目文档树与 VFS

本目录承载项目中的文档节点、文档生命周期、路径投影和文档读取能力。历史 `workspace` 前缀表示文档树能力族，不表示这里拥有整个数据工作区的业务，也不是 Project 的另一个名称。

- **Project 记录与生命周期**：使用 [`domains/projects`](../../domains/projects/README.md) 的公开入口。
- **数据工作区根目录**：由 [`runtime-paths`](../../shared/runtime-paths/README.md) 表达，外层 Host 在启动时解析并冻结。
- **Backend 唯一运行 owner**：由 [workspace-ownership](../../app-hosts/linnya/backend-runtime/features/workspace-ownership/README.md) 管理。
- **项目文档路径**：由 [VFS](./vfs/README.md) 在明确 `projectId` 的上下文中解析。
- **会话工作目录**：由 [`conversation-files`](../../domains/conversation-files/README.md) 拥有。

项目文档的稳定身份是节点 ID，项目归属是 `project_id`，虚拟地址是 VFS path。`workspace_nodes` 和 `workspace:/` 保留其已有存储与工具合同，不增加同义表、协议别名或运行时双读。路径相同不代表跨项目文档相同；Project ID 也不能用作宿主目录路径。

项目生命周期不经过 `WorkspaceService`；该历史门面只提供节点树、文档活动和项目文档统计。跨项目节点转移使用 Project 的公开身份检查，不自行解释项目生命周期。修改前按具体能力阅读相邻 feature README。

删除及删除前影响预览共用 [node-deletion](./node-deletion/README.md) 的活动子树查询；引用提醒由 Host 组合，不由 Workspace 读取引用表。

## 节点名称

新建文档可以带初始正文（`initialMarkdown`）和正文里 `[@ref]` 的来源快照（`initialCitations`），都与节点在同一事务里落库；只有 Markdown 文档接受。Workspace 不解释引用格式，由 Markdown 的创建处接纳，快照不合法时整次创建失败；没有快照的 ref 保持原样文字。来源快照只供宿主自己的入口使用，插件合同里没有。

文档和文件夹的名称不能带路径分隔符：VFS 按 `/` 切分路径，名为“A/B 对比”的文档会被当成两级目录，按路径读不到。规则只有一份，在 `@app/schemas` 的 [`normalizeWorkspaceNodeName`](../../../packages/schemas/src/workspace-node-name.ts)：去掉首尾的分隔符和空白，中间的分隔符换成“-”；整个名称就是“.”或“..”时按没有名称处理，它们在路径里表示当前和上级目录。其他字符照原样保留，`#`、`?`、`%` 都可以用。

- 后端在 `WorkspaceService` 创建、改名、取可用名称，以及回收站改名找回时执行；重名检查、写入、事件和返回的节点都用处理后的名称。插件经 Host 接口建节点和改名走的是同一处。
- 处理后没有名称：新建文档用该类型的默认名，其余入口抛 `WorkspaceNodeNameEmptyError`，界面显示“名称不能为空”。
- 让用户填名称的界面在提交前调用同一个函数，判空和完成提示才与实际写入的名称一致。
- 按路径写文件时 `/` 就是目录分隔，先切分再建节点，不受影响。
- 旧库里已有的带分隔符的名称不迁移；用户改一次名就会换成可用的名称。
