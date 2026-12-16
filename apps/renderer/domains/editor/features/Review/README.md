# 文档审阅

审阅侧栏用于选择审阅角色、填写背景和目标、查看并处理当前 Markdown 文档中的审阅批注。入口位于文档窗格。每次可选择至多三个系统或自定义角色。自定义角色由工作区保存，跨项目复用。

## 执行与批注

[运行编排](./orchestration/createReviewRunOrchestrator.ts)在审阅前保存文档并读取版本。[分段器](./utils/reviewDocumentChunker.ts)按完整根块导出文档片段。各角色依次审阅各段，每次通过 [独立 Agent 流](../../../../app/model-inference/README.md)调用审阅 Agent，隔离对话历史。片段携带文档身份、版本和块引用。角色提示词由[后端](../../../../../../src/app-hosts/linnya/agent-registry/agents/review/)提供。

[批注工具](../../../../../../src/domains/markdown/tools/create-annotations/MarkdownCreateAnnotationsTool.ts)校验版本，将引用解析为根块身份，把批注及审阅运行标识写入新文档版本。每段结束时读取最新版本，通过 [Annotation](../Annotation/README.md) 的 `mergeAnnotationsFromDocumentJson` 按批注身份追加缺失项，保留正文、撤销历史和批注草稿。审阅期间已被用户删除的段落，其批注不再合并。下一段携带本次读取的版本。后续正文保存由[文档会话](../document-session/README.md)负责合并和提交。

## 运行状态

- 每次异步操作结束后核对当前运行、编辑器、文档会话与取消信号。切换文档或重新启动审阅会中止旧运行，旧响应失效。
- 关闭面板或主动取消时停止后续调用。同一文档中已落库的批注仍会合并，取消不显示失败通知。
- 模型流失败时仍读取本段已落库的批注。读取失败、缺少文档版本或批注合并失败均终止审阅。失败时显示一次本地化原因。取消或失败后，有审阅批注时显示结果，否则返回设置页并保留配置。
- [侧栏](./ui/ReviewSidebar.vue)挂载时先对齐当前文档，已有审阅批注时直接显示结果。[结果页](./ui/views/ReviewDashboard.vue)从当前文档筛选审阅批注，按角色过滤，支持定位和删除。

[运行入口](./runtime.ts)按 Pinia 实例装配角色管理与运行编排。[Store](./store/reviewStore.ts)保存配置、进度和视图状态。[审阅规则](./functions/reviewRunPolicy.ts)负责批注识别、版本校验和失败原因映射。
