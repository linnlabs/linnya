/** Renderer gate 的发现范围；跨层 parity 使用根配置，不能污染生产 Renderer resolver。 */
export const RENDERER_TEST_INCLUDE = [
  'apps/renderer/**/*.{test,spec}.{js,mjs,cjs,ts,mts,cts,jsx,tsx}',
  'packages/renderer-ui/**/*.{test,spec}.{ts,tsx}',
  'packages/plugins/slides/src/renderer/**/*.{test,spec}.{ts,tsx}',
  'scripts/build/renderer-module-resolution/**/*.{test,spec}.ts',
];

// 这些测试使用真实 Host schema / normalization / plugin manifest，验证跨进程合同。
// 新增跨层场景在此登记；普通 UI 测试不能借用 Host resolver。
export const RENDERER_HOST_INTEGRATION_TESTS = [
  // 文档引用 Pending 夹具使用真实 Host Markdown parser，与其他 Revision 跨层测试同一 resolver。
  'apps/renderer/domains/editor/features/Revision/utils/pending/__test__/documentReferencePending.test.ts',
  // Conversation durable/live parity 直接读取 App Host 的正式投影。
  'apps/renderer/domains/conversation/services/messageProjection/__tests__/executionNoticeLifecycle.integration.test.ts',
  'apps/renderer/domains/conversation/services/messageProjection/__tests__/uiProjectionParity.spec.ts',
  'apps/renderer/domains/conversation/services/messageProjection/__tests__/errorProjection.test.ts',
  'apps/renderer/domains/conversation/services/messageProjection/__tests__/uiProjectionParityCoverage.test.ts',
  'apps/renderer/domains/conversation/features/research-run-presentation/researchDocumentSubmission.integration.test.ts',
  'apps/renderer/domains/conversation/features/research-run-presentation/researchRunPresentation.integration.test.ts',
  'apps/renderer/domains/conversation/features/research-run-presentation/researchCompletion.integration.test.ts',
  // 回答另存为文档与富复制：用真实 Host Markdown parser 走编辑器导入链，确认源 Markdown 原样落成文档节点与引用。
  'apps/renderer/domains/conversation/ui/tools/knowledge/export/saveTurnAnswerAsDocument.spec.ts',
  'apps/renderer/domains/conversation/ui/tools/knowledge/clipboard/richClipboardActions.spec.ts',
  // 文件树改名：从行内编辑走到真实 WorkspaceService 与失败合同，按数据库回读确认。
  'apps/renderer/domains/workspace/ui/sidebar/file-tree/TreeItem.rename.integration.test.ts',
  // 文件树只挂载可视行：键盘、改名、拖放和定位都走真实 WorkspaceService。
  'apps/renderer/domains/workspace/ui/sidebar/file-tree/FileTreeView.window.integration.test.ts',

  'apps/renderer/shared/utils/markdownSerializer.test.ts',
  'apps/renderer/app/plugins/builtin/platform.renderer.test.ts',
  'apps/renderer/domains/editor/core/extensionRegistry.conformance.test.ts',
  // 使用 Host 的真实 WASM 解析器验证生产编辑器的源码往返、历史与审阅。
  'apps/renderer/domains/editor/blocks/HtmlBlock/HtmlBlock.test.ts',
  'apps/renderer/domains/editor/blocks/ChartBlock/orchestration/useChartRevisionView.test.ts',
  'apps/renderer/domains/editor/features/Revision/utils/pending/chart/__test__/chartPendingRevisionApplier.test.ts',
  'apps/renderer/domains/editor/services/editorService.integration.test.ts',
  // 批注跟着正文走：生产扩展、真实 Markdown 解析器和文档会话一起跑，确认编辑、修订与保存后仍指着原来的字。
  'apps/renderer/domains/editor/features/Annotation/annotationAnchoring.test.ts',
  // 段落没了以后的评论：编辑器接真实后端的保存、转存与取回，确认删除、撤销和别处改动时列表不丢不重。
  'apps/renderer/domains/editor/features/Annotation/deletedParagraphComments.integration.test.ts',
  // 编辑器和别处同时改评论：接真实后端存取，确认两边写的都留下、正文照样存得进去。
  'apps/renderer/domains/editor/features/Annotation/concurrentComments.integration.test.ts',
  // 正文旁的评论从打开、写新的、换显示方式到窗格变窄：真实正文、会话与组件一起跑。
  'apps/renderer/domains/editor/features/Annotation/ui/editorCommentFlow.test.ts',
  'apps/renderer/domains/editor/extensions/clipboard/PlainTextMarkdownHandler.spec.ts',
  'apps/renderer/domains/editor/services/markdownRuntime/inlineProjection.spec.ts',
  'apps/renderer/domains/editor/services/markdownRuntime/materializer.spec.ts',
  'apps/renderer/domains/editor/blocks/ChartBlock/functions/chartBlockTransactions.test.ts',
  'apps/renderer/domains/editor/blocks/ChartBlock/functions/collectRemovedChartBlockIds.test.ts',
  'apps/renderer/domains/editor/features/Annotation/functions/annotationDocumentState.test.ts',
  'apps/renderer/domains/editor/features/Annotation/functions/resolveAnnotationTarget.test.ts',
  'apps/renderer/domains/editor/features/FindReplace/plugin/findReplacePlugin.test.js',
  'apps/renderer/domains/editor/features/Revision/utils/diffApplier.spec.ts',
  'apps/renderer/domains/editor/features/citation/__tests__/bibliographyAutoMaintain.spec.ts',
  'apps/renderer/domains/editor/features/Revision/utils/pending/__test__/citationHydrationHelper.spec.ts',
  'apps/renderer/domains/editor/features/Revision/utils/pending/__test__/pendingExecutionPlan.spec.ts',
  'apps/renderer/domains/editor/features/Revision/utils/pending/__test__/pendingRevisionHelpers.spec.ts',
  'apps/renderer/domains/editor/features/Revision/utils/pending/__test__/pendingTableBlockApplier.spec.ts',
  'apps/renderer/domains/editor/features/Revision/utils/pending/__test__/nonInsertPendingRevisionBatchApplier.spec.ts',
  'apps/renderer/domains/editor/features/Revision/utils/pending/chart/__test__/chartPendingPlan.test.ts',
  'apps/renderer/domains/editor/features/Revision/utils/pending/chart/__test__/chartPendingProjection.test.ts',
  'packages/plugins/slides/src/renderer/__tests__/rendererContract.test.ts',
  'apps/renderer/domains/editor/features/document-session/__tests__/markdownDocumentSession.test.ts',
  'apps/renderer/domains/editor/features/document-session/__tests__/readingPosition.test.ts',
  'apps/renderer/domains/editor/features/document-session/__tests__/remoteUpdateHistory.test.ts',
  'apps/renderer/domains/editor/features/Revision/utils/pending/__test__/horizontalRulePendingRevision.test.ts',
  'apps/renderer/domains/editor/features/Revision/utils/pending/__test__/imagePendingRevision.test.ts',
  'apps/renderer/domains/editor/features/Revision/utils/pending/__test__/latexPendingRevision.test.ts',
  'apps/renderer/domains/editor/features/Revision/utils/pending/__test__/annotationSyncWithPending.test.ts',
  'apps/renderer/domains/editor/features/Revision/utils/pending/__test__/linkPendingRevision.test.ts',
  'apps/renderer/domains/editor/features/Revision/utils/pending/__test__/listInsertPendingRevision.test.ts',
  'apps/renderer/domains/editor/features/Revision/utils/pending/__test__/tablePendingRevision.test.ts',
];
