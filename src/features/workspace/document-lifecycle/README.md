# Workspace Document Lifecycle

本 feature 拥有 Workspace 文档的创建与复制用例：规范化类型和名称（见[节点名称](../README.md#节点名称)）、生成同级唯一名称、确认源节点身份，再调用 Host 注入的文档生命周期 provider。它不读取或写入任何具体文档类型的卫星表。

界面上的“新建文件夹”也走这里（`createWorkspaceFolder`），与新建文档用同一条同级唯一命名规则；Agent 按路径补建父目录依赖原名，不走这条。

Host resolver 组合两类实现：

- 永久内建 Markdown provider 自己开启同步 SQLite 事务，原子创建节点与初始版本、或复制节点与正文。
- 插件 provider 适配 `createDocument` / `duplicateDocument` hook，插件拥有节点和内容的原子性。声明 `ownsRecordTag` 的类型在目标节点创建后可从复制请求读取字段映射，在同一写事务内保存改写后的布局。

创建请求可以带初始正文、引用来源和 `initialAnswerConversationId`（正文是哪段对话里的回答）。Workspace 只透传，正文由类型自己接纳；provider 可以在结果里回报没能带入的图片张数。带对话编号时，收不进来的图片和不合格的块留成文字；不带时按正文类型的严格规则，一处不合格整次失败。

两类 provider 共享动作合同，不共享事务实现。禁止在 `better-sqlite3` 同步事务回调中 `await` 插件 hook；那会在 Promise 完成前提交事务，形成伪原子写入。

声明 `ownsRecordTag` 的文档类型通过 Workspace 创建节点时，由 Host 在同一事务分配记录标签。复制钩子以请求的项目、父目录、类型、名称创建目标节点，字段、默认值与活动行在该节点返回前就绪，钩子随后按映射保存文档布局。回收与恢复保留原标签。见[语义层的专属记录标签](../../../domains/semantic-layer/README.md#文档专属记录标签)。
