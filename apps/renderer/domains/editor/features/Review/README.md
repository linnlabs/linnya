# 文档审阅

审阅侧栏用于选择审阅角色、填写背景和目标、查看并处理当前 Markdown 文档中的审阅批注。入口位于文档窗格。每次可选择至多三个系统或自定义角色。自定义角色由工作区保存，跨项目复用。

## 执行与批注

[运行编排](./orchestration/createReviewRunOrchestrator.ts)在审阅前保存并同步文档。同步后[分段器](./utils/reviewDocumentChunker.ts)只按完整根块的块数和字符数规则决定哪些根块身份分在一段；每次发送前再按上一次 `syncMarkdownDocumentSession` 返回的版本，用当前编辑器正文重新导出这一组块并把版本号直接写入 DocumentView。已删除的块跳过，期间新增的块不审也不重新分组；整组块都被删光时不发请求，仍计入完成进度。各角色依次审阅各段，每次通过 [独立 Agent 流](../../../../app/model-inference/README.md)调用审阅 Agent，隔离对话历史。片段携带文档身份、版本和块引用。角色提示词由[后端](../../../../../../src/app-hosts/linnya/agent-registry/agents/review/)提供。

[评论工具](../../../../../../src/domains/markdown/tools/create-annotations/MarkdownCreateAnnotationsTool.ts)校验版本，按每条评论的段落短编号和可选 `quote` 找到原文位置，把评论及审阅运行标识一次写入新文档版本；编号在当前文档里找不到的跳过，`quote` 找不到或出现多次的改为评论整段。每段结束时由[文档会话](../document-session/README.md)的 `syncMarkdownDocumentSession` 同步新增批注并返回版本，正文、撤销历史和批注草稿保留，下一段携带该版本。

## 运行状态

- 每次异步操作结束后核对当前运行、编辑器、文档会话与取消信号。切换文档或重新启动审阅会中止旧运行，旧响应失效。
- 关闭面板或主动取消时停止后续调用。同一文档中已落库的批注仍会同步，取消不显示失败通知。
- 模型流失败时仍同步本段已落库的批注。同步失败则终止审阅。失败时显示一次本地化原因。取消或失败后，有审阅批注时显示结果，否则返回设置页并保留配置。
- [侧栏](./ui/ReviewSidebar.vue)挂载时先对齐当前文档，已有审阅批注时直接显示结果。[结果页](./ui/views/ReviewDashboard.vue)从当前文档筛选审阅批注，按角色过滤，支持定位和删除。

[运行入口](./runtime.ts)按 Pinia 实例装配角色管理与运行编排。[Store](./store/reviewStore.ts)保存配置、进度和视图状态。[审阅规则](./functions/reviewRunPolicy.ts)负责批注识别和失败原因映射。
