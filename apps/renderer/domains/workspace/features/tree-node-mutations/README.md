# Workspace Tree Node Mutations

本 feature 编排侧边栏节点的创建、重命名、复制、删除及提交后的树刷新。

- Store 只注入响应式状态 action 和树刷新能力；
- 文档创建通道由 DocumentType registry 决定，不在 Store 猜测插件实现；
- 改名先用 `functions/resolveWorkspaceNodeRename` 得到真正写入的名称，判空和比较原名都用这个结果；规则与后端共用 `normalizeWorkspaceNodeName`，见[节点名称](../../../../../../src/features/workspace/README.md#节点名称)；
- mutation 失败统一抛出 `WorkspaceOperationError`，保留后端给出的结构化原因；调用方用 `resolveWorkspaceOperationError` 换成提示文字，不能一律写成“操作失败”。失败不写进树的 `error`，那是目录加载状态，写了会让下次进入项目重读整棵树；
- 公开 Store API 保持兼容，但异步业务流程由本 orchestration 持有。
